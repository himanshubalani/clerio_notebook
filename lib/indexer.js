import fs from "node:fs/promises";
import crypto from "node:crypto";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { YoutubeTranscript } from "youtube-transcript";
import { youtube } from '@googleapis/youtube';
import * as cheerio from "cheerio";
import officeParser from "officeparser";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { qdrant, ensureCollection } from "./rag/qdrant.js";
import { embedTexts } from "./rag/openai.js";

async function getYoutubeMetadata(videoId) {
  const yt = youtube({
    version: "v3",
    auth: config.youtubeApiKey,
  });

  const response = await yt.videos.list({
    part: ["snippet"],
    id: [videoId],
  });

  const video = response.data.items?.[0];

  if (!video) {
    throw new Error(`YouTube video not found: ${videoId}`);
  }

  return {
    videoId,
    title: video.snippet?.title || "Untitled YouTube Video",
    thumbnail:
      video.snippet?.thumbnails?.high?.url ||
      video.snippet?.thumbnails?.medium?.url ||
      video.snippet?.thumbnails?.default?.url ||
      null,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function chunkText(text, chunkSize = config.chunking.chunkSize, overlap = config.chunking.chunkOverlap) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  
  const chunks = [];
  let start = 0;
  
  while (start < clean.length) {
    let end = Math.min(start + chunkSize, clean.length);
    if (end < clean.length) {
      const lastSpace = clean.lastIndexOf(" ", end);
      if (lastSpace > start) end = lastSpace;
    }
    
    const chunk = clean.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    
    if (end >= clean.length) break;
    start = end - overlap;
    if (start < 0) start = 0;
  }
  
  return chunks;
}

// Custom PDF page renderer that injects a page marker before each page's text
function render_page(pageData) {
  return pageData.getTextContent({
    normalizeWhitespace: false,
    disableCombineTextItems: false,
  }).then(function (textContent) {
    let text = "";
    for (let item of textContent.items) {
      text += item.str + " ";
    }
    // Inject the page number marker before the text of each page
    return `\n[Page: ${pageData.pageIndex + 1}]\n` + text;
  });
}

/**
* Universal Source Indexer
* Routes the file/URL to the correct parser based on MIME type.
*/
export async function processSourceIndexing(jobData) {
  const { filePath, mimeType, sourceId, videoId, websiteUrl, originalName, conversationId } = jobData;
  let rawText = "";
  let sourceMetadata = null;
  
  try {
    console.log(`🔍 Extracting text for type: ${mimeType}`);
    
    // 1. YouTube Video (Transcript)
    if (mimeType === "video/youtube" && videoId) {
      const [transcript, youtubeMetadata] = await Promise.all([
        YoutubeTranscript.fetchTranscript(videoId),
        getYoutubeMetadata(videoId),
      ]);

      sourceMetadata = youtubeMetadata;

      rawText = transcript
        .map((t) => {
          const seconds = Math.floor(t.offset / 1000);
          return `[Time: ${seconds}] ${t.text}`;
        })
        .join("\n");
    } 
    
    // 2. Website Crawling
    else if (mimeType === "text/html" && websiteUrl) {
      const res = await fetch(websiteUrl);
      const html = await res.text();
      const $ = cheerio.load(html);
      // Remove scripts, styles, and navs
      $('script, style, noscript, nav, footer').remove();
      rawText = $('body').text().replace(/\s+/g, ' ').trim();
    } 
    
    // 3. PDF Parsing (with page markers)
    else if (mimeType === "application/pdf") {
      const buffer = await fs.readFile(filePath);
      // Pass our custom renderer to extract page numbers
      const pdfData = await pdfParse(buffer, { pagerender: render_page });
      rawText = pdfData.text;
    } 
    
    // 4. Powerpoint / Word Docs
    else if (mimeType === "ppt" || mimeType === "application/vnd.ms-powerpoint" || mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation") {
      rawText = await officeParser.parseOfficeAsync(filePath);
    } 
    
    // 5. Standard Text / Markdown / VTT Fallback
    else if (filePath) {
      rawText = await fs.readFile(filePath, "utf-8");
    }
    
    // -- Indexing Process --
    if (!rawText || rawText.trim().length === 0) {
      throw new Error("No readable text found in this source.");
    }
    
    const collection = await ensureCollection();
    const chunks = chunkText(rawText);
    const vectors = await embedTexts(chunks);
    
    // Keep track of the last seen time/page across chunk boundaries
    let currentPage = null;
    let currentTime = null;
    
    const points = chunks.map((chunk, i) => {
      const timeMatches = [...chunk.matchAll(/\[Time:\s*(\d+)\]/g)];
      const timestamp = timeMatches.length > 0
      ? parseInt(timeMatches[0][1], 10)
      : currentTime;
      
      if (timeMatches.length > 0) {
        currentTime = timestamp;
      }
      
      const pageMatches = [...chunk.matchAll(/\[Page:\s*(\d+)\]/g)];
      if (pageMatches.length > 0) {
        currentPage = parseInt(pageMatches[pageMatches.length - 1][1], 10);
      }
      
      return {
        id: crypto.randomUUID(),
        vector: vectors[i],
        payload: {
          text: chunk,
          source: originalName,
          filePath: filePath || null,
          chunkIndex: i,
          type: mimeType,
          videoId: sourceMetadata?.videoId || videoId || null,
          sourceUrl: sourceMetadata?.sourceUrl || null,
          sourceTitle: sourceMetadata?.title || null,
          thumbnail: sourceMetadata?.thumbnail || null,
          timestamp: currentTime,
          page: currentPage,
          conversationId: conversationId,
        },
      };
    });
    
    // Upload to Qdrant
    await qdrant.upsert(collection, { wait: true, points });
    
    // Update the database to mark it as COMPLETED (Turns UI Spinner Green)
    if (sourceId) {
      await prisma.source.update({
        where: { id: sourceId },
        data: { status: "COMPLETED" }
      });
    }
    
    return { chunks: chunks.length };
    
  } catch (error) {
    console.error(`❌ Indexing failed for ${originalName}:`, error);
    
    // Update database to mark it as FAILED (Turns UI Spinner Red)
    if (sourceId) {
      await prisma.source.update({
        where: { id: sourceId },
        data: { status: "FAILED" }
      });
    }
    throw error;
  }
}