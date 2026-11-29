import React, { useEffect, useState } from "react";
import { LifeBuoy, Plus, Send, CheckCircle2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function SupportPage() {
  const { user } = useAuth();
  const isStaff = user?.role === "owner" || user?.role === "admin";

  const [tickets, setTickets] = useState<any[]>([]);
  const [activeTicket, setActiveTicket] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);

  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState("medium");
  const [firstMsg, setFirstMsg] = useState("");
  const [reply, setReply] = useState("");
  const [creating, setCreating] = useState(false);

  const loadTickets = async () => {
    const res = await api.get("/system/tickets");
    setTickets(res.data.tickets || []);
  };

  const openTicket = async (id: string) => {
    const res = await api.get(`/system/tickets/${id}`);
    setActiveTicket(res.data.ticket);
    setMessages(res.data.messages || []);
  };

  useEffect(() => {
    loadTickets();
  }, []);

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !firstMsg.trim()) return;
    setCreating(true);
    try {
      const res = await api.post("/system/tickets", {
        subject,
        priority,
        message: firstMsg,
      });
      setSubject("");
      setFirstMsg("");
      await loadTickets();
      await openTicket(res.data.id);
    } finally {
      setCreating(false);
    }
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !reply.trim()) return;
    await api.post(`/system/tickets/${activeTicket.id}/reply`, { message: reply });
    setReply("");
    openTicket(activeTicket.id);
    loadTickets();
  };

  const closeTicket = async () => {
    if (!activeTicket) return;
    await api.post(`/system/tickets/${activeTicket.id}/reply`, { status: "closed" });
    openTicket(activeTicket.id);
    loadTickets();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
          <LifeBuoy className="w-6 h-6 text-orange-400" />
          Support Desk & Tickets
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Open technical support requests for Minecraft servers, Docker VMs, or quota upgrades.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="space-y-4">
          <form onSubmit={createTicket} className="sm-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
              New Support Ticket
            </h3>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject..."
              className="w-full sm-input"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-full sm-input"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High / Urgent</option>
            </select>
            <textarea
              required
              rows={3}
              value={firstMsg}
              onChange={(e) => setFirstMsg(e.target.value)}
              placeholder="Describe your issue..."
              className="w-full sm-input"
            />
            <button
              disabled={creating}
              type="submit"
              className="w-full sm-btn-primary py-2 text-xs flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Submit Ticket
            </button>
          </form>

          <div className="sm-card rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
            {tickets.length === 0 ? (
              <p className="p-6 text-center text-xs text-zinc-500">No tickets yet.</p>
            ) : (
              tickets.map((t) => (
                <button
                  key={t.id}
                  onClick={() => openTicket(t.id)}
                  className={`w-full p-4 text-left hover:bg-white/[0.03] transition-colors ${
                    activeTicket?.id === t.id ? "bg-orange-500/10" : ""
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white truncate">{t.subject}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded uppercase font-bold ${
                        t.status === "open"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-zinc-800 text-zinc-400"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1">
                    {isStaff ? `User: ${t.username} • ` : ""}Priority: {t.priority}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-2 sm-card rounded-2xl flex flex-col min-h-[460px]">
          {!activeTicket ? (
            <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
              Select a ticket from the left to view conversation.
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-white/[0.07] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">{activeTicket.subject}</h3>
                  <p className="text-[11px] text-zinc-500">
                    Ticket ID: {activeTicket.id} • Status: {activeTicket.status}
                  </p>
                </div>
                {activeTicket.status === "open" && (
                  <button
                    onClick={closeTicket}
                    className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1 text-emerald-300"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                  </button>
                )}
              </div>

              <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-96">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3.5 rounded-2xl max-w-xl ${
                      m.is_staff
                        ? "bg-orange-500/10 border border-orange-500/30 ml-auto"
                        : "bg-white/[0.03] border border-white/[0.06]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[11px] mb-1">
                      <span className="font-bold text-white">
                        {m.username} {m.is_staff ? "(Staff)" : ""}
                      </span>
                      <span className="text-zinc-500">
                        {new Date(m.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-200 whitespace-pre-wrap">{m.message}</p>
                  </div>
                ))}
              </div>

              <form
                onSubmit={sendReply}
                className="p-3 border-t border-white/[0.07] flex items-center gap-2"
              >
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a reply..."
                  className="sm-input flex-1"
                />
                <button type="submit" className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5" /> Reply
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
