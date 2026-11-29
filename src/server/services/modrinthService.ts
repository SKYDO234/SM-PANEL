import axios from "axios";
import fs from "fs-extra";
import path from "path";

const USER_AGENT = "SM-Panel/2.0 (JTG-Modrinth-Engine)";

export interface ModrinthSearchHit {
  project_id: string;
  slug: string;
  title: string;
  author: string;
  description: string;
  downloads: number;
  icon_url?: string;
  categories?: string[];
  versions?: string[];
  latest_version?: string;
}

export async function searchModrinthProjects(
  query: string,
  projectType: "plugin" | "mod" = "plugin",
  limit = 20
): Promise<ModrinthSearchHit[] | null> {
  try {
    const q = query.trim() || (projectType === "mod" ? "fabric-api" : "viaversion");
    const facets = JSON.stringify([[`project_type:${projectType}`]]);
    const res = await axios.get("https://api.modrinth.com/v2/search", {
      params: { query: q, facets, limit },
      headers: { "User-Agent": USER_AGENT },
      timeout: 8000,
    });
    if (res.data && Array.isArray(res.data.hits)) {
      return res.data.hits;
    }
    return [];
  } catch {
    // Return null if Modrinth API is unreachable (e.g. offline/restricted sandbox)
    return null;
  }
}

export async function getModrinthVersions(projectId: string): Promise<any[]> {
  const resp = await axios.get(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version`, {
    headers: { "User-Agent": USER_AGENT },
    timeout: 12000,
  });
  return Array.isArray(resp.data) ? resp.data : [];
}

export async function resolveModrinthVersionAndFile(
  projectId: string,
  serverType: string,
  serverVersion: string,
  specificVersionId?: string,
  specificFileUrl?: string,
  specificFileName?: string
): Promise<{ downloadUrl: string; filename: string; versionNumber: string } | null> {
  if (specificFileUrl && specificFileName) {
    return {
      downloadUrl: specificFileUrl,
      filename: specificFileName,
      versionNumber: "Selected Release",
    };
  }

  if (specificVersionId) {
    const vRes = await axios.get(`https://api.modrinth.com/v2/version/${encodeURIComponent(specificVersionId)}`, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 10000,
    });
    if (vRes.data?.files?.length > 0) {
      const file =
        vRes.data.files.find((f: any) => f.primary) ||
        vRes.data.files.find((f: any) => f.filename.endsWith(".jar")) ||
        vRes.data.files[0];
      return {
        downloadUrl: file.url,
        filename: file.filename,
        versionNumber: vRes.data.version_number || vRes.data.name,
      };
    }
  }

  const upperType = (serverType || "PAPER").toUpperCase();
  const isMod = ["FABRIC", "FORGE", "NEOFORGE", "QUILT"].includes(upperType);
  const loaders = isMod
    ? upperType === "QUILT"
      ? ["quilt", "fabric"]
      : [upperType.toLowerCase()]
    : ["paper", "spigot", "purpur", "bukkit", "folia"];

  let gameVer = String(serverVersion || "1.21.4").trim();
  if (gameVer.startsWith("26") || gameVer.toLowerCase() === "latest") {
    gameVer = "1.21.4";
  }

  const versions = await getModrinthVersions(projectId);
  if (!versions || versions.length === 0) return null;

  // A. Exact loader + exact game version
  let match = versions.find(
    (v: any) =>
      Array.isArray(v.loaders) &&
      v.loaders.some((l: string) => loaders.includes(l.toLowerCase())) &&
      Array.isArray(v.game_versions) &&
      v.game_versions.includes(gameVer)
  );

  // B. Exact loader + minor prefix
  if (!match) {
    const minorVer = gameVer.split(".").slice(0, 2).join(".");
    match = versions.find(
      (v: any) =>
        Array.isArray(v.loaders) &&
        v.loaders.some((l: string) => loaders.includes(l.toLowerCase())) &&
        Array.isArray(v.game_versions) &&
        v.game_versions.some((gv: string) => gv.startsWith(minorVer))
    );
  }

  // C. Exact loader
  if (!match) {
    match = versions.find(
      (v: any) =>
        Array.isArray(v.loaders) && v.loaders.some((l: string) => loaders.includes(l.toLowerCase()))
    );
  }

  // D. Fallback newest
  if (!match) match = versions[0];
  if (!match?.files?.length) return null;

  const file =
    match.files.find((f: any) => f.primary) ||
    match.files.find(
      (f: any) =>
        f.filename.endsWith(".jar") && !f.filename.includes("-sources") && !f.filename.includes("-dev")
    ) ||
    match.files.find((f: any) => f.filename.endsWith(".jar")) ||
    match.files[0];

  return {
    downloadUrl: file.url,
    filename: file.filename,
    versionNumber: match.version_number || match.name,
  };
}

export async function downloadAddonFileSafely(
  downloadUrl: string,
  targetDir: string,
  filename: string
): Promise<string> {
  await fs.ensureDir(targetDir);
  let safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!safeFilename.toLowerCase().endsWith(".jar")) {
    safeFilename += ".jar";
  }

  const finalFilePath = path.join(targetDir, safeFilename);
  const tempFilePath = path.join(targetDir, `${safeFilename}.${Date.now()}.download.tmp`);

  try {
    const response = await axios({
      url: downloadUrl,
      method: "GET",
      responseType: "stream",
      timeout: 60000,
      headers: { "User-Agent": USER_AGENT },
    });

    const writer = fs.createWriteStream(tempFilePath);
    response.data.pipe(writer);

    await new Promise<void>((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      response.data.on("error", reject);
    });

    const stat = await fs.stat(tempFilePath).catch(() => null);
    if (!stat || stat.size === 0) {
      throw new Error("Downloaded addon JAR was empty.");
    }

    await fs.move(tempFilePath, finalFilePath, { overwrite: true });
    return safeFilename;
  } catch (err) {
    await fs.remove(tempFilePath).catch(() => {});
    throw err;
  }
}
