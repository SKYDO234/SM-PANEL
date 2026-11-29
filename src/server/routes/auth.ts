import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import { db, createNotification, getSettingsMap, logActivity } from "../db.js";
import { requireAuth, signUserToken, AuthUser } from "../middleware/auth.js";

const router = Router();

router.post("/login", async (req, res) => {
  try {
    const { identifier, username, password, totpCode } = req.body;
    const loginId = String(identifier || username || "").trim();

    if (!loginId || !password) {
      return res.status(400).json({ error: "Username/email and password are required" });
    }

    const user = db
      .prepare("SELECT * FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
      .get(loginId, loginId) as any;

    if (!user) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    if (user.status === "suspended") {
      return res.status(403).json({ error: "Your account has been suspended by an administrator" });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    if (user.two_factor_enabled && user.two_factor_secret) {
      if (!totpCode) {
        return res.status(200).json({ requires2FA: true, message: "Enter your 6-digit authenticator code" });
      }
      const ok = authenticator.check(String(totpCode).trim(), user.two_factor_secret);
      if (!ok) {
        return res.status(401).json({ error: "Invalid 2FA verification code" });
      }
    }

    const token = signUserToken(user);
    logActivity(user.id, user.username, "auth", user.id, "USER_LOGIN", `Signed in to SM Panel`, req.ip);

    const { password_hash, two_factor_secret, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/register", async (req, res) => {
  try {
    const settings = getSettingsMap();
    if (settings.allow_registration === "false") {
      return res.status(403).json({ error: "Public user registration is currently disabled" });
    }

    const { username, email, password } = req.body;
    if (!username || !email || !password) {
      return res.status(400).json({ error: "Username, email, and password are required" });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }

    const cleanUser = String(username).trim();
    const cleanEmail = String(email).trim().toLowerCase();

    const exists = db
      .prepare("SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
      .get(cleanUser, cleanEmail);
    if (exists) {
      return res.status(400).json({ error: "Username or email is already registered" });
    }

    const defaultPlan = (db.prepare("SELECT * FROM plans WHERE is_default = 1 LIMIT 1").get() as any) || {
      ram_mb: 8192,
      cpu_limit: 400,
      disk_gb: 50,
      max_servers: 6,
    };

    const id = "usr-" + crypto.randomUUID().slice(0, 8);
    const hash = await bcrypt.hash(password, 10);

    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
      VALUES (?, ?, ?, ?, 'user', 'active', ?, ?, ?, ?)
    `).run(
      id,
      cleanUser,
      cleanEmail,
      hash,
      defaultPlan.ram_mb,
      defaultPlan.cpu_limit,
      defaultPlan.disk_gb,
      defaultPlan.max_servers
    );

    createNotification(
      id,
      "Account Ready!",
      "Welcome to SM Panel! Deploy a Minecraft server or Docker container from the Quick Deploy menu.",
      "success",
      "/deploy"
    );
    logActivity(id, cleanUser, "auth", id, "USER_REGISTER", "Created new SM Panel user account", req.ip);

    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
    const token = signUserToken(user);
    const { password_hash, two_factor_secret, ...safeUser } = user;
    res.status(201).json({ token, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/me", requireAuth, (req, res) => {
  const u = (req as any).user as AuthUser;
  const full = db.prepare("SELECT * FROM users WHERE id = ?").get(u.id) as any;
  const { password_hash, two_factor_secret, ...safeUser } = full;

  // Compute current quota usage across both MC & Docker VMs
  const mcUsage = db
    .prepare(
      "SELECT COUNT(*) as count, COALESCE(SUM(ram_mb), 0) as ram, COALESCE(SUM(cpu_limit), 0) as cpu, COALESCE(SUM(disk_gb), 0) as disk FROM mc_servers WHERE owner_id = ?"
    )
    .get(u.id) as any;

  const vmUsage = db
    .prepare(
      "SELECT COUNT(*) as count, COALESCE(SUM(memory_mb), 0) as ram, COALESCE(SUM(cpu_cores * 100), 0) as cpu, COALESCE(SUM(disk_gb), 0) as disk FROM docker_vms WHERE owner_id = ?"
    )
    .get(u.id) as any;

  res.json({
    user: safeUser,
    quota: {
      usedServers: (mcUsage?.count || 0) + (vmUsage?.count || 0),
      maxServers: full.max_servers,
      usedRamMb: (mcUsage?.ram || 0) + (vmUsage?.ram || 0),
      maxRamMb: full.ram_limit_mb,
      usedCpu: Math.round((mcUsage?.cpu || 0) + (vmUsage?.cpu || 0)),
      maxCpu: full.cpu_limit,
      usedDiskGb: (mcUsage?.disk || 0) + (vmUsage?.disk || 0),
      maxDiskGb: full.disk_limit_gb,
    },
  });
});

router.put("/profile", requireAuth, async (req, res) => {
  try {
    const u = (req as any).user as AuthUser;
    const { username, email, avatar } = req.body;
    const updates: string[] = [];
    const vals: any[] = [];

    if (username) {
      const clash = db
        .prepare("SELECT id FROM users WHERE lower(username) = lower(?) AND id != ?")
        .get(username.trim(), u.id);
      if (clash) return res.status(400).json({ error: "Username already taken" });
      updates.push("username = ?");
      vals.push(username.trim());
    }
    if (email) {
      const clash = db
        .prepare("SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?")
        .get(email.trim(), u.id);
      if (clash) return res.status(400).json({ error: "Email already in use" });
      updates.push("email = ?");
      vals.push(email.trim().toLowerCase());
    }
    if (avatar !== undefined) {
      updates.push("avatar = ?");
      vals.push(avatar);
    }

    if (updates.length > 0) {
      updates.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(u.id);
      db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).run(...vals);
    }

    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(u.id) as any;
    const { password_hash, two_factor_secret, ...safe } = updated;
    res.json({ success: true, user: safe });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/password", requireAuth, async (req, res) => {
  try {
    const u = (req as any).user as AuthUser;
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: "Valid current and new password (min 6 chars) required" });
    }
    const row = db.prepare("SELECT * FROM users WHERE id = ?").get(u.id) as any;
    const ok = await bcrypt.compare(currentPassword, row.password_hash);
    if (!ok) return res.status(401).json({ error: "Current password is incorrect" });

    const hash = await bcrypt.hash(newPassword, 10);
    db.prepare(
      "UPDATE users SET password_hash = ?, password_version = password_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(hash, u.id);

    logActivity(u.id, u.username, "auth", u.id, "PASSWORD_CHANGED", "Updated account password");
    res.json({ success: true, message: "Password updated successfully" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/2fa/setup", requireAuth, async (req, res) => {
  try {
    const u = (req as any).user as AuthUser;
    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri(u.email, "SM Panel", secret);
    const qrDataUrl = await QRCode.toDataURL(otpauth);
    db.prepare("UPDATE users SET two_factor_secret = ? WHERE id = ?").run(secret, u.id);
    res.json({ secret, qrDataUrl });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/2fa/enable", requireAuth, (req, res) => {
  const u = (req as any).user as AuthUser;
  const { code } = req.body;
  const row = db.prepare("SELECT two_factor_secret FROM users WHERE id = ?").get(u.id) as any;
  if (!row?.two_factor_secret) return res.status(400).json({ error: "Run 2FA setup first" });
  if (!authenticator.check(String(code || "").trim(), row.two_factor_secret)) {
    return res.status(400).json({ error: "Invalid authenticator code" });
  }
  db.prepare("UPDATE users SET two_factor_enabled = 1 WHERE id = ?").run(u.id);
  res.json({ success: true });
});

router.post("/2fa/disable", requireAuth, (req, res) => {
  const u = (req as any).user as AuthUser;
  db.prepare("UPDATE users SET two_factor_enabled = 0, two_factor_secret = '' WHERE id = ?").run(u.id);
  res.json({ success: true });
});

export default router;
