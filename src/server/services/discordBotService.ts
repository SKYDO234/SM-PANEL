import WebSocket from "ws";
import axios from "axios";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db, getSettingsMap, setSetting, createNotification, logActivity } from "../db.js";
import { provisionMinecraftFiles, startMinecraftServer } from "./minecraftRuntime.js";
import { assignAdditionalAllocation } from "./pterodactylService.js";

export interface DiscordBotState {
  enabled: boolean;
  status: "offline" | "connecting" | "online" | "error";
  botTag: string;
  botId: string;
  guildId: string;
  adminDiscordIds: string[];
  prefix: string;
  lastError: string;
  connectedAt: string | null;
  pendingSessionsCount: number;
}

interface PendingWizardSession {
  step: "await_username" | "await_register_confirm" | "await_email";
  discordAdminId: string;
  discordAdminTag: string;
  channelId: string;
  ramMb: number;
  cpuPercent: number;
  diskGb: number;
  port?: number;
  software: string;
  serverName?: string;
  targetUsername?: string;
  createdAt: number;
}

class DiscordProvisioningBotManager {
  private ws: WebSocket | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private lastSeq: number | null = null;

  private status: DiscordBotState["status"] = "offline";
  private botTag = "";
  private botId = "";
  private lastError = "";
  private connectedAt: string | null = null;

  // Interactive multi-step wizard sessions keyed by `${channelId}:${discordUserId}`
  private sessions = new Map<string, PendingWizardSession>();

  public logBot(level: "info" | "warn" | "error" | "success", actor: string, command: string, message: string) {
    const id = "dblog-" + crypto.randomUUID().slice(0, 8);
    try {
      db.prepare(
        "INSERT INTO discord_bot_logs (id, level, actor, command, message) VALUES (?, ?, ?, ?, ?)"
      ).run(id, level, actor, command, message);
    } catch {}
  }

  public getLogs(limit = 60) {
    return db
      .prepare("SELECT * FROM discord_bot_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit);
  }

  public getState(): DiscordBotState {
    const s = getSettingsMap();
    const adminIds = (s.discord_admin_ids || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    return {
      enabled: s.discord_bot_enabled === "true",
      status: this.status,
      botTag: this.botTag,
      botId: this.botId,
      guildId: s.discord_guild_id || "",
      adminDiscordIds: adminIds,
      prefix: s.discord_bot_prefix || "!",
      lastError: this.lastError,
      connectedAt: this.connectedAt,
      pendingSessionsCount: this.sessions.size,
    };
  }

  public async initFromSettings() {
    const s = getSettingsMap();
    if (s.discord_bot_enabled === "true" && s.discord_bot_token?.trim()) {
      await this.startBot(s.discord_bot_token.trim(), s.discord_guild_id?.trim() || "");
    }
  }

  public async configureAndStart(opts: {
    token: string;
    guildId: string;
    adminIds?: string;
    prefix?: string;
    enabled?: boolean;
  }): Promise<DiscordBotState> {
    const cleanToken = String(opts.token || "").trim();
    const cleanGuild = String(opts.guildId || "").trim();
    const cleanAdmins = String(opts.adminIds ?? "").trim();
    const cleanPrefix = String(opts.prefix || "!").trim() || "!";
    const enableFlag = opts.enabled !== false;

    setSetting("discord_bot_token", cleanToken, "discord");
    setSetting("discord_guild_id", cleanGuild, "discord");
    setSetting("discord_admin_ids", cleanAdmins, "discord");
    setSetting("discord_bot_prefix", cleanPrefix, "discord");
    setSetting("discord_bot_enabled", enableFlag ? "true" : "false", "discord");

    if (!enableFlag || !cleanToken) {
      this.stopBot();
      return this.getState();
    }

    await this.startBot(cleanToken, cleanGuild);
    return this.getState();
  }

  public stopBot() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close(1000, "Stopped by Admin");
      } catch {}
      this.ws = null;
    }
    this.status = "offline";
    this.connectedAt = null;
    this.logBot("info", "admin", "stop", "Discord Bot disconnected.");
  }

  public async startBot(token: string, guildId: string) {
    this.stopBot();
    this.status = "connecting";
    this.lastError = "";

    try {
      // Validate token via Discord REST v10 /users/@me first
      const meResp = await axios.get("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bot ${token}` },
        timeout: 10000,
      });
      const me = meResp.data;
      this.botId = me.id;
      this.botTag = `${me.username}${me.discriminator && me.discriminator !== "0" ? `#${me.discriminator}` : ""}`;

      // Register Guild Slash Commands (/create-server, /servers, /allocations) if guildId provided
      if (guildId && this.botId) {
        await this.registerGuildSlashCommands(token, this.botId, guildId).catch((e) => {
          this.logBot("warn", "system", "slash-sync", `Slash command registration notice: ${e.message}`);
        });
      }

      // Connect to Discord Gateway v10 WebSocket
      this.connectGateway(token, guildId);
    } catch (err: any) {
      const detail =
        err.response?.data?.message ||
        err.message ||
        "Unable to reach Discord API (check Bot Token or outbound network)";
      this.status = "error";
      this.lastError = detail;
      this.logBot("error", "system", "connect", `Discord connection error: ${detail}`);
    }
  }

  private async registerGuildSlashCommands(token: string, appId: string, guildId: string) {
    const commands = [
      {
        name: "create-server",
        description: "[Admin/Owner Only] Provision a server with RAM/CPU/Disk/Port allocations for any user",
        options: [
          { name: "ram_mb", description: "RAM in MB (e.g. 2048 or 4096)", type: 4, required: true },
          { name: "cpu_percent", description: "CPU limit % (e.g. 200 = 2 Cores)", type: 4, required: true },
          { name: "disk_gb", description: "Disk storage in GB (e.g. 20)", type: 4, required: true },
          { name: "port", description: "Optional port allocation (leave empty for auto)", type: 4, required: false },
          {
            name: "software",
            description: "Server Egg / Software",
            type: 3,
            required: false,
            choices: [
              { name: "PaperMC", value: "PAPER" },
              { name: "Purpur", value: "PURPUR" },
              { name: "Fabric", value: "FABRIC" },
              { name: "Vanilla", value: "VANILLA" },
              { name: "Velocity Proxy", value: "VELOCITY" },
              { name: "Node.js Bot", value: "NODEJS" },
              { name: "Python Bot", value: "PYTHON" },
            ],
          },
          { name: "username", description: "Optional panel username (if omitted, bot asks interactively)", type: 3, required: false },
        ],
      },
      {
        name: "panel-stats",
        description: "[Admin/Owner Only] Show SM Panel cluster nodes, allocations, and server count",
      },
    ];

    await axios.put(
      `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`,
      commands,
      {
        headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
        timeout: 10000,
      }
    );
    this.logBot("success", this.botTag, "slash-sync", `Registered /create-server & /panel-stats in Guild ${guildId}`);
  }

  private connectGateway(token: string, guildId: string) {
    // Intents: GUILDS (1<<0) | GUILD_MESSAGES (1<<9) | DIRECT_MESSAGES (1<<12) | MESSAGE_CONTENT (1<<15) = 37377
    const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
    const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
    this.ws = ws;

    ws.on("message", async (raw) => {
      try {
        const payload = JSON.parse(raw.toString());
        const { op, t, s, d } = payload;
        if (s !== null && s !== undefined) this.lastSeq = s;

        if (op === 10) {
          // HELLO -> start heartbeat + send IDENTIFY
          const interval = d.heartbeat_interval || 41250;
          if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 1, d: this.lastSeq }));
            }
          }, interval);

          ws.send(
            JSON.stringify({
              op: 2,
              d: {
                token,
                intents: INTENTS,
                properties: { os: "linux", browser: "sm-panel", device: "sm-panel" },
                presence: {
                  activities: [{ name: "SM Panel • !create /allocations", type: 3 }],
                  status: "online",
                },
              },
            })
          );
        } else if (op === 0 && t === "READY") {
          this.status = "online";
          this.connectedAt = new Date().toISOString();
          this.lastError = "";
          this.logBot("success", this.botTag, "READY", `Bot is ONLINE in Discord Gateway (Guild target: ${guildId || "any"})`);
        } else if (op === 0 && t === "MESSAGE_CREATE") {
          if (d.author?.bot) return;
          if (guildId && d.guild_id && d.guild_id !== guildId) return;

          const isOwnerOrAdmin = this.checkDiscordMemberIsAdmin(d);
          const replyObj = await this.processIncomingCommand({
            channelId: d.channel_id,
            discordUserId: d.author.id,
            discordUserTag: d.author.username,
            isDiscordAdminOrOwner: isOwnerOrAdmin,
            content: String(d.content || "").trim(),
          });

          if (replyObj) {
            await axios
              .post(
                `https://discord.com/api/v10/channels/${d.channel_id}/messages`,
                {
                  embeds: [
                    {
                      title: replyObj.title,
                      description: replyObj.description,
                      color: replyObj.color,
                      timestamp: new Date().toISOString(),
                      footer: { text: "SM Panel Discord Provisioner" },
                    },
                  ],
                },
                { headers: { Authorization: `Bot ${token}` } }
              )
              .catch(() => {});
          }
        } else if (op === 0 && t === "INTERACTION_CREATE") {
          if (guildId && d.guild_id && d.guild_id !== guildId) return;
          await this.handleSlashInteraction(token, d);
        }
      } catch {}
    });

    ws.on("close", (code) => {
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      if (code === 4004) {
        this.status = "error";
        this.lastError = "Discord Gateway rejected Bot Token (4004 Authentication Failed)";
        return;
      }
      if (code === 4014) {
        this.status = "error";
        this.lastError = "Enable 'Message Content Intent' in Discord Developer Portal -> Bot Settings (Code 4014)";
        this.logBot("error", "system", "intents", this.lastError);
        return;
      }
      if (getSettingsMap().discord_bot_enabled === "true") {
        this.status = "connecting";
        this.reconnectTimer = setTimeout(() => this.connectGateway(token, guildId), 6000);
      }
    });

    ws.on("error", (err) => {
      this.status = "error";
      this.lastError = err.message;
    });
  }

  private checkDiscordMemberIsAdmin(d: any): boolean {
    const s = getSettingsMap();
    const allowList = (s.discord_admin_ids || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (d.author?.id && allowList.includes(d.author.id)) return true;

    // Check Discord ADMINISTRATOR (0x8) or MANAGE_GUILD (0x20) permission bitfield if present
    if (d.member?.permissions) {
      try {
        const perms = BigInt(d.member.permissions);
        if ((perms & 0x8n) === 0x8n || (perms & 0x20n) === 0x20n) return true;
      } catch {}
    }
    return false;
  }

  private async handleSlashInteraction(token: string, d: any) {
    const isAllowed = this.checkDiscordMemberIsAdmin({
      author: d.member?.user || d.user,
      member: d.member,
    });
    const userObj = d.member?.user || d.user;
    const cmdName = d.data?.name;

    let reply = {
      title: "Access Denied",
      description: "⛔ Only the **Server Owner** or **Administrators** can run SM Panel provisioning commands.",
      color: 0xef4444,
    };

    if (isAllowed) {
      if (cmdName === "panel-stats") {
        reply = this.buildPanelStatsEmbed();
      } else if (cmdName === "create-server") {
        const opts: Record<string, any> = {};
        for (const o of d.data?.options || []) opts[o.name] = o.value;
        const cmdStr = `!create ${opts.ram_mb || 2048} ${opts.cpu_percent || 200} ${opts.disk_gb || 20} ${
          opts.port || "auto"
        } ${opts.software || "PAPER"}${opts.username ? ` ${opts.username}` : ""}`;
        const out = await this.processIncomingCommand({
          channelId: d.channel_id,
          discordUserId: userObj.id,
          discordUserTag: userObj.username,
          isDiscordAdminOrOwner: true,
          content: cmdStr,
        });
        if (out) reply = out;
      }
    }

    await axios
      .post(`https://discord.com/api/v10/interactions/${d.id}/${d.token}/callback`, {
        type: 4,
        data: {
          embeds: [
            {
              title: reply.title,
              description: reply.description,
              color: reply.color,
            },
          ],
        },
      })
      .catch(() => {});
  }

  private buildPanelStatsEmbed() {
    const mcCount = (db.prepare("SELECT COUNT(*) as c FROM mc_servers").get() as any)?.c || 0;
    const vmCount = (db.prepare("SELECT COUNT(*) as c FROM docker_vms").get() as any)?.c || 0;
    const userCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as any)?.c || 0;
    const freePorts =
      (
        db
          .prepare("SELECT COUNT(*) as c FROM allocations WHERE assigned_id = '' OR assigned_id IS NULL")
          .get() as any
      )?.c || 0;

    return {
      title: "📊 SM Panel Cluster Overview",
      description: [
        `• **Game / App Servers:** \`${mcCount}\``,
        `• **Docker Linux VMs:** \`${vmCount}\``,
        `• **Registered Users:** \`${userCount}\``,
        `• **Free Port Allocations:** \`${freePorts}\``,
      ].join("\n"),
      color: 0xf97316,
    };
  }

  /**
   * Core Command & Interactive User Lookup / Auto-Registration Engine!
   * Works identically for real Discord Gateway messages AND the Built-in Admin Discord Simulator!
   */
  public async processIncomingCommand(input: {
    channelId: string;
    discordUserId: string;
    discordUserTag: string;
    isDiscordAdminOrOwner: boolean;
    content: string;
  }): Promise<{ title: string; description: string; color: number; createdServer?: any; createdUser?: any } | null> {
    const s = getSettingsMap();
    const prefix = s.discord_bot_prefix || "!";
    const sessionKey = `${input.channelId}:${input.discordUserId}`;
    const text = input.content.trim();
    if (!text) return null;

    // 1. Check if there is an active interactive wizard session for this Admin
    const activeSession = this.sessions.get(sessionKey);
    if (activeSession && !text.startsWith(prefix)) {
      if (!input.isDiscordAdminOrOwner) {
        return {
          title: "⛔ Permission Denied",
          description: "Only the Discord Server Owner or Panel Admins can complete server provisioning.",
          color: 0xef4444,
        };
      }

      if (text.toLowerCase() === "cancel") {
        this.sessions.delete(sessionKey);
        return {
          title: "🚫 Provisioning Cancelled",
          description: "Interactive server creation session has been cancelled.",
          color: 0x71717a,
        };
      }

      if (activeSession.step === "await_username") {
        const candidateUsername = text.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 32);
        if (candidateUsername.length < 2) {
          return {
            title: "⚠️ Invalid Username",
            description: "Please reply with a valid username (at least 2 alphanumeric characters), or type `cancel`.",
            color: 0xf59e0b,
          };
        }

        const existingUser = db
          .prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)")
          .get(candidateUsername) as any;

        if (existingUser) {
          this.sessions.delete(sessionKey);
          return await this.finalizeServerProvisioning(activeSession, existingUser, undefined);
        } else {
          activeSession.targetUsername = candidateUsername;
          activeSession.step = "await_register_confirm";
          this.sessions.set(sessionKey, activeSession);
          return {
            title: `👤 User '${candidateUsername}' Not Found — Register Automatically?`,
            description: [
              `No panel account exists yet for **\`${candidateUsername}\`**.`,
              "",
              "Reply with:",
              `• **\`register\`** (or an email like \`${candidateUsername}@smpanel.gg\`) to **auto-register** this user and immediately deploy their server!`,
              "• **`cancel`** to abort.",
            ].join("\n"),
            color: 0xf59e0b,
          };
        }
      }

      if (activeSession.step === "await_register_confirm") {
        const uname = activeSession.targetUsername || "player";
        const customEmail = text.includes("@") ? text.trim() : `${uname.toLowerCase()}@discord.smpanel.local`;
        const plainPassword = "Sm!" + crypto.randomBytes(5).toString("hex");
        const passwordHash = bcrypt.hashSync(plainPassword, 10);
        const newUserId = "usr-" + crypto.randomUUID().slice(0, 8);

        db.prepare(`
          INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
          VALUES (?, ?, ?, ?, 'user', 'active', ?, ?, ?, 10)
        `).run(
          newUserId,
          uname,
          customEmail,
          passwordHash,
          Math.max(8192, activeSession.ramMb * 2),
          Math.max(400, activeSession.cpuPercent * 2),
          Math.max(50, activeSession.diskGb * 2)
        );

        const newUser = db.prepare("SELECT * FROM users WHERE id = ?").get(newUserId) as any;
        this.logBot("success", input.discordUserTag, "auto-register", `Auto-registered panel user '${uname}' (${customEmail})`);
        this.sessions.delete(sessionKey);

        return await this.finalizeServerProvisioning(activeSession, newUser, {
          email: customEmail,
          plainPassword,
        });
      }
    }

    // 2. Prefix Commands (`!help`, `!stats`, `!allocations`, `!create ...`)
    if (!text.startsWith(prefix)) return null;

    const args = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (args.shift() || "").toLowerCase();

    // Enforce Admin / Owner Only guard on all bot commands!
    if (!input.isDiscordAdminOrOwner) {
      this.logBot("warn", input.discordUserTag, cmd, "Blocked unauthorized non-admin Discord user command");
      return {
        title: "⛔ Admin / Owner Restricted Command",
        description:
          "Only the **Discord Guild Owner** or authorized **Panel Administrators** are permitted to run SM Panel bot commands.",
        color: 0xef4444,
      };
    }

    if (cmd === "help") {
      return {
        title: "🤖 SM Panel Discord Bot — Admin Commands",
        description: [
          `**\`${prefix}create <ramMB> <cpu%> <diskGB> [port|auto] [software]\`**`,
          `↳ Allocates resources & asks you for the target **username** (auto-registers if new, then creates the server!).`,
          "",
          `**\`${prefix}create <ramMB> <cpu%> <diskGB> <port|auto> <software> <username>\`**`,
          `↳ Direct one-line provisioning for \`<username>\`.`,
          "",
          `**\`${prefix}allocations\`** — List free & assigned port allocations`,
          `**\`${prefix}stats\`** — View cluster nodes, servers & user counts`,
          "",
          `*Example:* \`${prefix}create 4096 200 25 auto PAPER\``,
        ].join("\n"),
        color: 0xf97316,
      };
    }

    if (cmd === "stats") {
      return this.buildPanelStatsEmbed();
    }

    if (cmd === "allocations") {
      const rows = db.prepare("SELECT port, assigned_id, is_primary FROM allocations ORDER BY port ASC LIMIT 25").all() as any[];
      const lines = rows.map((r) =>
        r.assigned_id ? `🔴 \`:${r.port}\` → \`${r.assigned_id}\`` : `🟢 \`:${r.port}\` → **Available**`
      );
      return {
        title: "🔌 Node Port Allocations Pool",
        description: lines.join("\n") || "No allocations in pool.",
        color: 0x38bdf8,
      };
    }

    if (cmd === "create" || cmd === "createserver" || cmd === "deploy") {
      const ramMb = parseInt(args[0] || "2048", 10);
      const cpuPercent = parseInt(args[1] || "200", 10);
      const diskGb = parseInt(args[2] || "20", 10);
      const rawPort = args[3] && args[3].toLowerCase() !== "auto" ? parseInt(args[3], 10) : undefined;
      const software = (args[4] || "PAPER").toUpperCase();
      const inlineUsername = args[5];

      if (isNaN(ramMb) || ramMb < 256 || isNaN(cpuPercent) || cpuPercent < 25 || isNaN(diskGb) || diskGb < 1) {
        return {
          title: "⚠️ Usage: `!create <ramMB> <cpu%> <diskGB> [port|auto] [software]`",
          description: `Example: \`${prefix}create 4096 200 25 auto PAPER\``,
          color: 0xf59e0b,
        };
      }

      const wiz: PendingWizardSession = {
        step: "await_username",
        discordAdminId: input.discordUserId,
        discordAdminTag: input.discordUserTag,
        channelId: input.channelId,
        ramMb,
        cpuPercent,
        diskGb,
        port: rawPort && !isNaN(rawPort) ? rawPort : undefined,
        software,
        createdAt: Date.now(),
      };

      // If username was passed inline, jump straight to lookup / registration prompt!
      if (inlineUsername) {
        const existingUser = db
          .prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)")
          .get(inlineUsername) as any;
        if (existingUser) {
          return await this.finalizeServerProvisioning(wiz, existingUser, undefined);
        }
        wiz.targetUsername = inlineUsername;
        wiz.step = "await_register_confirm";
        this.sessions.set(sessionKey, wiz);
        return {
          title: `👤 User '${inlineUsername}' Not Found — Register Now?`,
          description: `User **\`${inlineUsername}\`** is not registered yet.\nReply **\`register\`** (or enter their email) to create their account and provision the **${ramMb} MB ${software}** server automatically!`,
          color: 0xf59e0b,
        };
      }

      this.sessions.set(sessionKey, wiz);
      return {
        title: "📝 Step 1/2 — Enter Target Panel Username",
        description: [
          `Allocations queued: **${ramMb} MB RAM** • **${cpuPercent}% CPU** • **${diskGb} GB Disk** • **Port: ${
            wiz.port || "Auto"
          }** • **Egg: ${software}**`,
          "",
          "👉 **Please reply with the Panel Username** for this server.",
          "*(If the user doesn't have an account yet, I will offer to register them automatically!)*",
        ].join("\n"),
        color: 0xf97316,
      };
    }

    return {
      title: "❓ Unknown Command",
      description: `Type **\`${prefix}help\`** to view all SM Panel Discord Bot commands.`,
      color: 0x71717a,
    };
  }

  private async finalizeServerProvisioning(
    wiz: PendingWizardSession,
    targetUser: any,
    newlyRegistered?: { email: string; plainPassword: string }
  ) {
    const srvId = "mc-" + crypto.randomUUID().slice(0, 8);
    const alloc = assignAdditionalAllocation("mc", srvId, "local", wiz.port, "Discord Bot Provisioned") as any;
    db.prepare("UPDATE allocations SET is_primary = 1 WHERE id = ?").run(alloc.id);

    const matchedEgg =
      (db.prepare("SELECT * FROM eggs WHERE software_code = ? LIMIT 1").get(wiz.software) as any) ||
      (db.prepare("SELECT * FROM eggs WHERE id = 'egg-paper'").get() as any);

    const serverName = wiz.serverName || `${targetUser.username}-${wiz.software.toLowerCase()}-${alloc.port}`;
    const sftpUser = `srv_${srvId.replace("mc-", "")}`;
    const sftpPass = crypto.randomBytes(6).toString("hex") + "!";

    db.prepare(`
      INSERT INTO mc_servers (
        id, name, owner_id, node_id, software, version, java_version, port,
        ram_mb, cpu_limit, disk_gb, runtime_type, container_id, startup_command,
        server_jar, motd, max_players, status, sftp_username, sftp_password,
        egg_id, nest_id
      ) VALUES (?, ?, ?, 'local', ?, '1.21.4', '21', ?, ?, ?, ?, 'local', ?, ?, 'server.jar', ?, 30, 'stopped', ?, ?, ?, ?)
    `).run(
      srvId,
      serverName,
      targetUser.id,
      matchedEgg?.software_code || wiz.software,
      alloc.port,
      wiz.ramMb,
      wiz.cpuPercent,
      wiz.diskGb,
      `local-${srvId}`,
      matchedEgg?.startup_command || "",
      `§6§l${targetUser.username}'s Server §8» §fSM Panel`,
      sftpUser,
      sftpPass,
      matchedEgg?.id || "egg-paper",
      matchedEgg?.nest_id || "nest-minecraft"
    );

    const created = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(srvId) as any;
    await provisionMinecraftFiles(created, false);
    await startMinecraftServer(srvId).catch(() => {});

    createNotification(
      targetUser.id,
      `Discord Bot Provisioned Server: ${serverName}`,
      `Allocated ${wiz.ramMb}MB RAM, ${wiz.cpuPercent}% CPU, ${wiz.diskGb}GB Disk on port ${alloc.port}.`,
      "success",
      `/minecraft/${srvId}`
    );
    logActivity(
      targetUser.id,
      wiz.discordAdminTag,
      "mc",
      srvId,
      "DISCORD_BOT_CREATE",
      `Discord bot created server ${serverName} (:${alloc.port}) for ${targetUser.username}`
    );
    this.logBot(
      "success",
      wiz.discordAdminTag,
      "create",
      `Provisioned server '${serverName}' (${ srvId }) on port ${alloc.port} for user '${targetUser.username}'`
    );

    const lines = [
      `✅ **Server Name:** \`${serverName}\` (\`${srvId}\`)`,
      `👤 **Owner Account:** \`${targetUser.username}\``,
      `🔌 **Primary Allocation:** \`0.0.0.0:${alloc.port}\``,
      `⚙️ **Resources:** \`${wiz.ramMb} MB RAM\` • \`${wiz.cpuPercent}% CPU\` • \`${wiz.diskGb} GB Disk\``,
      `🥚 **Egg / Software:** \`${matchedEgg?.name || wiz.software}\``,
    ];

    if (newlyRegistered) {
      lines.push(
        "",
        "🆕 **New Panel Account Auto-Registered:**",
        `• **Username:** \`${targetUser.username}\``,
        `• **Email:** \`${newlyRegistered.email}\``,
        `• **Temporary Password:** ||\`${newlyRegistered.plainPassword}\`||`
      );
    }

    return {
      title: "🚀 Server Provisioned & Starting!",
      description: lines.join("\n"),
      color: 0x10b981,
      createdServer: created,
      createdUser: newlyRegistered ? { username: targetUser.username, email: newlyRegistered.email } : undefined,
    };
  }
}

export const discordBotManager = new DiscordProvisioningBotManager();
