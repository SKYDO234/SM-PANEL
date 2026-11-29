import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { RotateCw, Terminal as TermIcon, Wifi, WifiOff } from "lucide-react";

interface Props {
  vmId: string;
  vmName: string;
  isRunning: boolean;
}

export default function XtermWebSsh({ vmId, vmName, isRunning }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const [connected, setConnected] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: {
        background: "#060608",
        foreground: "#f4f4f5",
        cursor: "#f97316",
        selectionBackground: "rgba(249, 115, 22, 0.3)",
        black: "#18181b",
        red: "#fb7185",
        green: "#34d399",
        yellow: "#fbbf24",
        blue: "#60a5fa",
        magenta: "#c084fc",
        cyan: "#22d3ee",
        white: "#e4e4e7",
      },
      rows: 26,
      cols: 105,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    setTimeout(() => {
      try {
        fitAddon.fit();
      } catch {}
    }, 80);

    termRef.current = term;

    if (!isRunning) {
      term.writeln("\x1b[38;5;208m[SM Panel WebSSH]\x1b[0m Container is currently stopped.");
      term.writeln("Click \x1b[32mStart\x1b[0m in the power bar above to boot your Linux shell.");
      return () => {
        term.dispose();
      };
    }

    const token = localStorage.getItem("sm_panel_token") || "";
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/ws/webssh?vmId=${encodeURIComponent(
      vmId
    )}&token=${encodeURIComponent(token)}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      try {
        fitAddon.fit();
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      } catch {}
    };

    ws.onmessage = (evt) => {
      term.write(typeof evt.data === "string" ? evt.data : "");
    };

    ws.onclose = () => {
      setConnected(false);
    };

    const dataSub = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    });

    const onResize = () => {
      try {
        fitAddon.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
      } catch {}
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      dataSub.dispose();
      try {
        ws.close();
      } catch {}
      term.dispose();
    };
  }, [vmId, isRunning, sessionKey]);

  const resetShell = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "reset" }));
    } else {
      setSessionKey((k) => k + 1);
    }
  };

  return (
    <div className="sm-card rounded-2xl overflow-hidden border border-white/[0.08]">
      <div className="px-4 py-2.5 bg-[#101015] border-b border-white/[0.07] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
          </div>
          <span className="text-xs font-mono text-zinc-300 flex items-center gap-1.5 ml-2">
            <TermIcon className="w-3.5 h-3.5 text-orange-400" />
            root@{vmName}:~ (Persistent PTY WebSSH)
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
              connected
                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                : "bg-zinc-800 text-zinc-400"
            }`}
          >
            {connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {connected ? "Interactive PTY" : "Disconnected"}
          </span>
          <button
            onClick={resetShell}
            className="sm-btn-ghost px-2.5 py-1 text-[11px] flex items-center gap-1"
            title="Restart shell session"
          >
            <RotateCw className="w-3 h-3" /> Reset Shell
          </button>
        </div>
      </div>

      <div ref={containerRef} className="p-2.5 bg-[#060608] min-h-[430px]" />
    </div>
  );
}
