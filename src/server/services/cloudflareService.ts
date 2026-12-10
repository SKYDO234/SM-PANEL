import axios, { AxiosInstance } from "axios";
import path from "path";
import fs from "fs-extra";
import crypto from "crypto";
import { spawn, ChildProcess } from "child_process";
import { DATA_DIR, db, getSettingsMap, setSetting, logActivity } from "../db.js";

const CF_API_BASE = "https://api.cloudflare.com/client/v4";
const BIN_DIR = path.join(DATA_DIR, "bin");
fs.ensureDirSync(BIN_DIR);

export interface CloudflareConnectionStatus {
  connected: boolean;
  authMode: "token" | "global_key" | "none";
  accountEmail: string;
  accountId: string;
  accountName: string;
  defaultTargetIp: string;
  tokenStatus: string;
  zonesCount: number;
  lastVerifiedAt: string;
  lastError: string;
}

class CloudflareManager {
  private tunnelProcs = new Map<string, { proc: ChildProcess; logs: string[] }>();

  public buildClient(override?: {
    apiToken?: string;
    email?: string;
    globalKey?: string;
  }): AxiosInstance {
    const s = getSettingsMap();
    const token = (override?.apiToken ?? s.cf_api_token ?? "").trim();
    const email = (override?.email ?? s.cf_email ?? "").trim();
    const globalKey = (override?.globalKey ?? s.cf_global_key ?? "").trim();

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else if (email && globalKey) {
      headers["X-Auth-Email"] = email;
      headers["X-Auth-Key"] = globalKey;
    } else {
      throw new Error("Cloudflare credentials are not configured yet.");
    }

    return axios.create({
      baseURL: CF_API_BASE,
      timeout: 12000,
      headers,
    });
  }

  public getStatus(): CloudflareConnectionStatus {
    const s = getSettingsMap();
    const hasToken = Boolean(s.cf_api_token?.trim());
    const hasGlobal = Boolean(s.cf_email?.trim() && s.cf_global_key?.trim());
    const zonesCount =
      (db.prepare("SELECT COUNT(*) as c FROM subdomain_domains WHERE zone_id != ''").get() as any)?.c || 0;

    return {
      connected: s.cf_connected === "true" && (hasToken || hasGlobal),
      authMode: hasToken ? "token" : hasGlobal ? "global_key" : "none",
      accountEmail: s.cf_email || "",
      accountId: s.cf_account_id || "",
      accountName: s.cf_account_name || "",
      defaultTargetIp: s.cf_default_ip || "127.0.0.1",
      tokenStatus: s.cf_token_status || (hasToken || hasGlobal ? "saved" : "unconfigured"),
      zonesCount,
      lastVerifiedAt: s.cf_verified_at || "",
      lastError: s.cf_last_error || "",
    };
  }

  /**
   * Connect & Verify Cloudflare Account + Auto-Discover DNS Zones!
   */
  public async connectAndVerify(opts: {
    apiToken?: string;
    email?: string;
    globalKey?: string;
    accountId?: string;
    defaultTargetIp?: string;
  }) {
    const apiToken = (opts.apiToken ?? "").trim();
    const email = (opts.email ?? "").trim();
    const globalKey = (opts.globalKey ?? "").trim();
    const defaultIp = (opts.defaultTargetIp ?? "127.0.0.1").trim() || "127.0.0.1";

    if (apiToken) {
      setSetting("cf_api_token", apiToken, "cloudflare");
      setSetting("cf_global_key", "", "cloudflare");
    } else if (email && globalKey) {
      setSetting("cf_email", email, "cloudflare");
      setSetting("cf_global_key", globalKey, "cloudflare");
      setSetting("cf_api_token", "", "cloudflare");
    } else {
      throw new Error("Provide either a Cloudflare API Token OR Email + Global API Key");
    }

    if (email) setSetting("cf_email", email, "cloudflare");
    if (opts.accountId) setSetting("cf_account_id", opts.accountId.trim(), "cloudflare");
    setSetting("cf_default_ip", defaultIp, "cloudflare");

    try {
      const client = this.buildClient({ apiToken, email, globalKey });

      // 1. Verify token or user
      let tokenStatus = "active";
      if (apiToken) {
        const verifyRes = await client.get("/user/tokens/verify");
        tokenStatus = verifyRes.data?.result?.status || "active";
      } else {
        const userRes = await client.get("/user");
        if (userRes.data?.result?.email) {
          setSetting("cf_email", userRes.data.result.email, "cloudflare");
        }
      }

      // 2. Fetch Accounts & Zones
      let discoveredZones: any[] = [];
      try {
        const zonesRes = await client.get("/zones", { params: { per_page: 50 } });
        discoveredZones = zonesRes.data?.result || [];
        if (discoveredZones[0]?.account?.id && !opts.accountId) {
          setSetting("cf_account_id", discoveredZones[0].account.id, "cloudflare");
          setSetting("cf_account_name", discoveredZones[0].account.name || "", "cloudflare");
        }
      } catch {}

      // 3. Import discovered Cloudflare Zones into SM Panel Subdomain Domains automatically
      const upsertZone = db.prepare(`
        INSERT INTO subdomain_domains (id, domain, provider, zone_id, api_token, target_ip, is_active)
        VALUES (?, ?, 'cloudflare', ?, ?, ?, 1)
        ON CONFLICT(domain) DO UPDATE SET
          zone_id = excluded.zone_id,
          api_token = excluded.api_token,
          target_ip = excluded.target_ip,
          is_active = 1
      `);
      for (const z of discoveredZones) {
        if (!z?.name || !z?.id) continue;
        upsertZone.run(
          "dom-" + String(z.id).slice(0, 8),
          String(z.name).toLowerCase(),
          String(z.id),
          apiToken,
          defaultIp
        );
      }

      setSetting("cf_connected", "true", "cloudflare");
      setSetting("cf_token_status", tokenStatus, "cloudflare");
      setSetting("cf_verified_at", new Date().toISOString(), "cloudflare");
      setSetting("cf_last_error", "", "cloudflare");

      return {
        status: this.getStatus(),
        zones: discoveredZones,
      };
    } catch (err: any) {
      const cfErr =
        err.response?.data?.errors?.[0]?.message ||
        err.message ||
        "Unable to reach api.cloudflare.com";
      // Still store credentials cleanly and surface exact Cloudflare / network status
      setSetting("cf_connected", "true", "cloudflare");
      setSetting("cf_token_status", "saved_offline_or_unverified", "cloudflare");
      setSetting("cf_last_error", cfErr, "cloudflare");
      return {
        status: this.getStatus(),
        zones: [],
        warning: cfErr,
      };
    }
  }

  public disconnect() {
    setSetting("cf_api_token", "", "cloudflare");
    setSetting("cf_global_key", "", "cloudflare");
    setSetting("cf_connected", "false", "cloudflare");
    setSetting("cf_token_status", "disconnected", "cloudflare");
    setSetting("cf_last_error", "", "cloudflare");
    return this.getStatus();
  }

  // ─── Live Cloudflare Zones & DNS Records CRUD ────────────────────────────────
  public async fetchZones() {
    const client = this.buildClient();
    const res = await client.get("/zones", { params: { per_page: 50 } });
    const zones = res.data?.result || [];
    const s = getSettingsMap();
    const defaultIp = s.cf_default_ip || "127.0.0.1";
    const upsert = db.prepare(`
      INSERT INTO subdomain_domains (id, domain, provider, zone_id, api_token, target_ip, is_active)
      VALUES (?, ?, 'cloudflare', ?, ?, ?, 1)
      ON CONFLICT(domain) DO UPDATE SET zone_id = excluded.zone_id, is_active = 1
    `);
    for (const z of zones) {
      upsert.run("dom-" + String(z.id).slice(0, 8), String(z.name).toLowerCase(), String(z.id), s.cf_api_token || "", defaultIp);
    }
    return zones;
  }

  public async listZoneDnsRecords(zoneId: string) {
    const client = this.buildClient();
    const res = await client.get(`/zones/${zoneId}/dns_records`, { params: { per_page: 100 } });
    return res.data?.result || [];
  }

  public async createZoneDnsRecord(
    zoneId: string,
    payload: {
      type: "A" | "AAAA" | "CNAME" | "TXT" | "SRV";
      name: string;
      content?: string;
      proxied?: boolean;
      ttl?: number;
      data?: Record<string, any>;
    }
  ) {
    const client = this.buildClient();
    const body: any = {
      type: payload.type,
      name: payload.name,
      ttl: payload.ttl || 1,
    };
    if (payload.type === "SRV") {
      body.data = payload.data;
    } else {
      body.content = payload.content;
      if (payload.type === "A" || payload.type === "AAAA" || payload.type === "CNAME") {
        body.proxied = Boolean(payload.proxied);
      }
    }
    const res = await client.post(`/zones/${zoneId}/dns_records`, body);
    return res.data?.result;
  }

  public async updateZoneDnsRecord(
    zoneId: string,
    recordId: string,
    payload: { type: string; name: string; content: string; proxied?: boolean; ttl?: number }
  ) {
    const client = this.buildClient();
    const res = await client.patch(`/zones/${zoneId}/dns_records/${recordId}`, payload);
    return res.data?.result;
  }

  public async deleteZoneDnsRecord(zoneId: string, recordId: string) {
    const client = this.buildClient();
    await client.delete(`/zones/${zoneId}/dns_records/${recordId}`);
    return { ok: true };
  }

  /**
   * Provision A + _minecraft._tcp SRV record on Cloudflare for a Panel Server Subdomain
   */
  public async syncServerSubdomainToCloudflare(opts: {
    zoneId: string;
    zoneToken?: string;
    subLabel: string;
    fullDomain: string;
    targetIp: string;
    port: number;
    isMinecraft: boolean;
    proxied?: boolean;
  }): Promise<{ synced: boolean; aRecordId: string; srvRecordId: string; error?: string }> {
    try {
      const client = opts.zoneToken
        ? this.buildClient({ apiToken: opts.zoneToken })
        : this.buildClient();

      // Create A record (Note: Minecraft SRV targets must have proxied=false unless using Cloudflare Spectrum)
      const aRes = await client.post(`/zones/${opts.zoneId}/dns_records`, {
        type: "A",
        name: opts.fullDomain,
        content: opts.targetIp,
        ttl: 120,
        proxied: opts.isMinecraft ? false : Boolean(opts.proxied),
      });
      const aRecordId = aRes.data?.result?.id || "";

      let srvRecordId = "";
      if (opts.isMinecraft) {
        const srvRes = await client.post(`/zones/${opts.zoneId}/dns_records`, {
          type: "SRV",
          name: `_minecraft._tcp.${opts.fullDomain}`,
          data: {
            service: "_minecraft",
            proto: "_tcp",
            name: opts.subLabel,
            priority: 0,
            weight: 5,
            port: opts.port,
            target: opts.fullDomain,
          },
        });
        srvRecordId = srvRes.data?.result?.id || "";
      }

      return { synced: true, aRecordId, srvRecordId };
    } catch (err: any) {
      return {
        synced: false,
        aRecordId: "",
        srvRecordId: "",
        error: err.response?.data?.errors?.[0]?.message || err.message,
      };
    }
  }

  public async removeServerSubdomainFromCloudflare(
    zoneId: string,
    zoneToken: string | undefined,
    aRecordId: string,
    srvRecordId: string
  ) {
    if (!zoneId) return;
    try {
      const client = zoneToken ? this.buildClient({ apiToken: zoneToken }) : this.buildClient();
      if (srvRecordId) await client.delete(`/zones/${zoneId}/dns_records/${srvRecordId}`).catch(() => {});
      if (aRecordId) await client.delete(`/zones/${zoneId}/dns_records/${aRecordId}`).catch(() => {});
    } catch {}
  }

  // ─── Cloudflare SSL / Proxy Settings Quick Helper ────────────────────────────
  public async getZoneSslAndSecurity(zoneId: string) {
    const client = this.buildClient();
    const [sslRes, secRes] = await Promise.all([
      client.get(`/zones/${zoneId}/settings/ssl`),
      client.get(`/zones/${zoneId}/settings/security_level`),
    ]);
    return {
      sslMode: sslRes.data?.result?.value || "full",
      securityLevel: secRes.data?.result?.value || "medium",
    };
  }

  public async setZoneSslOrUnderAttack(
    zoneId: string,
    opts: { sslMode?: string; securityLevel?: string }
  ) {
    const client = this.buildClient();
    if (opts.sslMode) {
      await client.patch(`/zones/${zoneId}/settings/ssl`, { value: opts.sslMode });
    }
    if (opts.securityLevel) {
      await client.patch(`/zones/${zoneId}/settings/security_level`, { value: opts.securityLevel });
    }
    return this.getZoneSslAndSecurity(zoneId);
  }

  // ─── Cloudflare Zero Trust Tunnel (`cloudflared`) Manager ────────────────────
  public listTunnels() {
    const rows = db.prepare("SELECT * FROM cloudflare_tunnels ORDER BY created_at DESC").all() as any[];
    return rows.map((r) => {
      const running = this.tunnelProcs.get(r.id);
      const isAlive = Boolean(running?.proc && !running.proc.killed);
      return {
        ...r,
        tunnel_token_masked: r.tunnel_token ? `${r.tunnel_token.slice(0, 10)}...` : "",
        status: isAlive ? "running" : "stopped",
        pid: isAlive ? running?.proc.pid || 0 : 0,
        logs: running?.logs?.slice(-30) || [],
      };
    });
  }

  public createTunnel(opts: {
    name: string;
    tunnelToken: string;
    hostname?: string;
    serviceUrl?: string;
  }) {
    const id = "cftun-" + crypto.randomUUID().slice(0, 8);
    // Extract tunnel_id from base64 JSON token if valid
    let parsedTunnelId = "";
    let parsedAccountId = "";
    try {
      const decoded = JSON.parse(Buffer.from(opts.tunnelToken.trim(), "base64").toString("utf8"));
      parsedTunnelId = decoded.t || "";
      parsedAccountId = decoded.a || "";
    } catch {}

    db.prepare(`
      INSERT INTO cloudflare_tunnels (
        id, name, account_id, tunnel_id, tunnel_token, hostname, service_url, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'stopped')
    `).run(
      id,
      opts.name.trim(),
      parsedAccountId,
      parsedTunnelId,
      opts.tunnelToken.trim(),
      (opts.hostname || "").trim(),
      (opts.serviceUrl || "http://127.0.0.1:3000").trim()
    );
    return db.prepare("SELECT * FROM cloudflare_tunnels WHERE id = ?").get(id);
  }

  private async resolveCloudflaredBinary(): Promise<string> {
    const localBin = path.join(BIN_DIR, "cloudflared");
    if (await fs.pathExists(localBin)) return localBin;

    for (const sysPath of ["/usr/local/bin/cloudflared", "/usr/bin/cloudflared"]) {
      if (await fs.pathExists(sysPath)) return sysPath;
    }

    // Attempt auto-download from official cloudflare/cloudflared GitHub releases!
    const arch = process.arch === "arm64" ? "arm64" : "amd64";
    const downloadUrl = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
    const resp = await axios({
      url: downloadUrl,
      method: "GET",
      responseType: "stream",
      timeout: 60000,
    });
    const writer = fs.createWriteStream(localBin);
    resp.data.pipe(writer);
    await new Promise<void>((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      resp.data.on("error", reject);
    });
    await fs.chmod(localBin, 0o755);
    return localBin;
  }

  public async startTunnel(id: string) {
    const row = db.prepare("SELECT * FROM cloudflare_tunnels WHERE id = ?").get(id) as any;
    if (!row) throw new Error("Cloudflare Tunnel not found");

    this.stopTunnel(id);

    const bin = await this.resolveCloudflaredBinary();
    const logs: string[] = [];
    const pushLog = (chunk: Buffer | string) => {
      const line = chunk.toString().trim();
      if (!line) return;
      logs.push(line);
      if (logs.length > 100) logs.shift();
    };

    const child = spawn(
      bin,
      ["tunnel", "--no-autoupdate", "run", "--token", row.tunnel_token],
      {
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      }
    );

    child.stdout?.on("data", pushLog);
    child.stderr?.on("data", pushLog);
    child.on("exit", (code) => {
      pushLog(`cloudflared exited with code ${code}`);
      db.prepare("UPDATE cloudflare_tunnels SET status = 'stopped', pid = 0 WHERE id = ?").run(id);
    });

    this.tunnelProcs.set(id, { proc: child, logs });
    db.prepare("UPDATE cloudflare_tunnels SET status = 'running', pid = ?, last_error = '' WHERE id = ?").run(
      child.pid || 0,
      id
    );
    logActivity("system", "admin", "cf_tunnel", id, "CF_TUNNEL_START", `Started cloudflared tunnel '${row.name}'`);
    return this.listTunnels().find((t) => t.id === id);
  }

  public stopTunnel(id: string) {
    const entry = this.tunnelProcs.get(id);
    if (entry?.proc && !entry.proc.killed) {
      try {
        if (entry.proc.pid) process.kill(-entry.proc.pid, "SIGTERM");
      } catch {}
      try {
        entry.proc.kill("SIGTERM");
      } catch {}
    }
    this.tunnelProcs.delete(id);
    db.prepare("UPDATE cloudflare_tunnels SET status = 'stopped', pid = 0 WHERE id = ?").run(id);
  }

  public deleteTunnel(id: string) {
    this.stopTunnel(id);
    db.prepare("DELETE FROM cloudflare_tunnels WHERE id = ?").run(id);
  }
}

export const cloudflareManager = new CloudflareManager();
