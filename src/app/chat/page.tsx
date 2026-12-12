"use client";

import * as React from "react";
import { ChatContainer } from "@/components/chat/ChatContainer";

export default function ChatPage() {
  return (
    <div className="w-full h-full min-h-0 flex-1 flex flex-col max-w-full overflow-hidden">
      <ChatContainer />
    </div>
  );
}
