import fs from "node:fs/promises";
import crypto from "node:crypto";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { YoutubeTranscript } from "youtube-transcript";
import { youtube } from "@googleapis/youtube";
import * as cheerio from "cheerio";
import officeParser from "officeparser";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { qdrant, ensureCollection } from "./rag/qdrant.js";
import { embedTexts } from "./rag/openai.js";

async function getYoutubeMetadata(videoId) {
  let title = `YouTube: ${videoId}`;
  let thumbnail = null;

  // 1. Try YouTube Data API if key is provided
  if (config.youtubeApiKey) {
    try {
      const yt = youtube({
        version: "v3",
        auth: config.youtubeApiKey,
      });

      const response = await yt.videos.list({
        part: ["snippet"],
        id: [videoId],
      });

      const video = response.data.items?.[0];
      if (video?.snippet?.title) {
        title = video.snippet.title;
        thumbnail =
          video.snippet?.thumbnails?.high?.url ||
          video.snippet?.thumbnails?.medium?.url ||
          video.snippet?.thumbnails?.default?.url ||
          null;
      }
    } catch (err) {
      console.warn("YouTube API failed, falling back to oEmbed:", err.message);
    }
  }

  // 2. Fallback to oEmbed (works without requiring a YouTube API key)
  if (title === `YouTube: ${videoId}`) {
    try {
      const res = await fetch(
        `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.title) {
          title = data.title;
          thumbnail = data.thumbnail_url || null;
        }
      }
    } catch (e) {
      console.warn("oEmbed fetch failed:", e.message);
    }
  }

  return {
    videoId,
    title,
    thumbnail,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function chunkText(
  text,
  chunkSize = config.chunking.chunkSize,
  overlap = config.chunking.chunkOverlap
) {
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

function render_page(pageData) {
  return pageData
    .getTextContent({
      normalizeWhitespace: false,
      disableCombineTextItems: false,
    })
    .then(function (textContent) {
      let text = "";
      for (let item of textContent.items) {
        text += item.str + " ";
      }
      return `\n[Page: ${pageData.pageIndex + 1}]\n` + text;
    });
}

/**
 * Universal Source Indexer
 */
export async function processSourceIndexing(jobData) {
  const {
    filePath,
    mimeType,
    sourceId,
    videoId,
    websiteUrl,
    originalName,
    conversationId,
  } = jobData;
  let rawText = "";
  let sourceMetadata = null;

  try {
    console.log(`🔍 Extracting text for type: ${mimeType}`);

    // 1. YouTube Video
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

    // 2. Website Crawling & Title Extraction
    else if (mimeType === "text/html" && websiteUrl) {
      const res = await fetch(websiteUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });
      const html = await res.text();
      const $ = cheerio.load(html);

      // Extract website title
      const ogTitle = $('meta[property="og:title"]').attr("content");
      const tagTitle = $("title").text().trim();
      const h1Title = $("h1").first().text().trim();
      const pageTitle = (ogTitle || tagTitle || h1Title || websiteUrl)
        .replace(/\s+/g, " ")
        .trim();

      sourceMetadata = {
        title: pageTitle,
        sourceUrl: websiteUrl,
      };

      $("script, style, noscript, nav, footer, header, svg").remove();
      rawText = $("body").text().replace(/\s+/g, " ").trim();
    }

    // 3. PDF Parsing
    else if (mimeType === "application/pdf") {
      const buffer = await fs.readFile(filePath);
      const pdfData = await pdfParse(buffer, { pagerender: render_page });
      rawText = pdfData.text;
    }

    // 4. Powerpoint / Office Docs
    else if (
      mimeType === "ppt" ||
      mimeType === "application/vnd.ms-powerpoint" ||
      mimeType ===
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ) {
      rawText = await officeParser.parseOfficeAsync(filePath);
    }

    // 5. Standard Text / Markdown / VTT
    else if (filePath) {
      rawText = await fs.readFile(filePath, "utf-8");
    }

    if (!rawText || rawText.trim().length === 0) {
      throw new Error("No readable text found in this source.");
    }

    const collection = await ensureCollection();
    const chunks = chunkText(rawText);
    const vectors = await embedTexts(chunks);

    let currentPage = null;
    let currentTime = null;

    const finalSourceName = sourceMetadata?.title || originalName;
    const finalSourceType =
      mimeType === "text/html"
        ? "website"
        : mimeType === "video/youtube"
        ? "youtube"
        : mimeType === "application/pdf"
        ? "pdf"
        : mimeType;

    const points = chunks.map((chunk, i) => {
      const timeMatches = [...chunk.matchAll(/\[Time:\s*(\d+)\]/g)];
      const timestamp =
        timeMatches.length > 0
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
          source: finalSourceName,
          filePath: filePath || null,
          chunkIndex: i,
          type: finalSourceType,
          videoId: sourceMetadata?.videoId || videoId || null,
          sourceUrl: sourceMetadata?.sourceUrl || websiteUrl || null,
          sourceTitle: sourceMetadata?.title || null,
          thumbnail: sourceMetadata?.thumbnail || null,
          timestamp: currentTime,
          page: currentPage,
          sourceId: sourceId || null,
          conversationId: conversationId,
        },
      };
    });

    await qdrant.upsert(collection, { wait: true, points });

    // Update database with title and COMPLETED status
    if (sourceId) {
      await prisma.source.update({
        where: { id: sourceId },
        data: {
          name: finalSourceName,
          status: "COMPLETED",
        },
      });
    }

    return { chunks: chunks.length };
  } catch (error) {
    console.error(`❌ Indexing failed for ${originalName}:`, error);

    if (sourceId) {
      await prisma.source.update({
        where: { id: sourceId },
        data: { status: "FAILED" },
      });
    }
    throw error;
  }
}