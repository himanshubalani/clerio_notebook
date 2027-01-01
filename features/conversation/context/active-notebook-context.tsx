"use client";

import React, { createContext, useContext, useState } from "react";

type ActiveNotebookContextType = {
  activeId: string | null;
  setActiveId: (id: string | null) => void;
};

const ActiveNotebookContext = createContext<ActiveNotebookContextType>({
  activeId: null,
  setActiveId: () => {},
});

export function ActiveNotebookProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);

  return (
    <ActiveNotebookContext.Provider value={{ activeId, setActiveId }}>
      {children}
    </ActiveNotebookContext.Provider>
  );
}

export function useActiveNotebook() {
  return useContext(ActiveNotebookContext);
}