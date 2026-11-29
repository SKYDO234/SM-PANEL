import path from "path";
import fs from "fs-extra";
import zlib from "zlib";
import * as archiverPkg from "archiver";
import { MC_SERVERS_DIR, BACKUPS_DIR } from "../db.js";
import { extractArchive } from "../utils/extract.js";

const archiver = (archiverPkg as any).default || archiverPkg;

export async function getLevelName(serverDir: string): Promise<string> {
  const propsPath = path.join(serverDir, "server.properties");
  if (fs.existsSync(propsPath)) {
    const props = await fs.readFile(propsPath, "utf-8");
    const match = props.match(/^level-name=(.*)$/m);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return "world";
}

export async function setLevelNameInProperties(serverDir: string, newLevelName: string): Promise<void> {
  const propsPath = path.join(serverDir, "server.properties");
  if (fs.existsSync(propsPath)) {
    let props = await fs.readFile(propsPath, "utf-8");
    if (/^level-name=.*$/m.test(props)) {
      props = props.replace(/^level-name=.*$/m, `level-name=${newLevelName}`);
    } else {
      props += `\nlevel-name=${newLevelName}\n`;
    }
    await fs.writeFile(propsPath, props, "utf-8");
  } else {
    await fs.writeFile(propsPath, `level-name=${newLevelName}\n`, "utf-8");
  }
}

/**
 * Lightweight gzipped NBT string/int reader for level.dat so we never need native addons.
 */
function parseLevelDatMetadata(rawBuffer: Buffer): {
  worldName?: string;
  worldVersion?: string;
  dataVersion?: number;
} {
  try {
    const buf =
      rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b ? zlib.gunzipSync(rawBuffer) : rawBuffer;

    const readAsciiValueAfterTag = (tagName: string): string | undefined => {
      const needle = Buffer.from(tagName, "utf-8");
      const idx = buf.indexOf(needle);
      if (idx <= 2) return undefined;
      // In NBT: [tagType=0x08 (TAG_String)][nameLen uint16BE][name bytes][valLen uint16BE][val bytes]
      const valLenOffset = idx + needle.length;
      if (valLenOffset + 2 > buf.length) return undefined;
      const strLen = buf.readUInt16BE(valLenOffset);
      if (strLen > 0 && strLen < 128 && valLenOffset + 2 + strLen <= buf.length) {
        const candidate = buf.subarray(valLenOffset + 2, valLenOffset + 2 + strLen).toString("utf-8");
        if (/^[\x20-\x7E\u00A0-\uFFFF]+$/.test(candidate)) {
          return candidate;
        }
      }
      return undefined;
    };

    const readIntValueAfterTag = (tagName: string): number | undefined => {
      const needle = Buffer.from(tagName, "utf-8");
      const idx = buf.indexOf(needle);
      if (idx <= 2) return undefined;
      const valOffset = idx + needle.length;
      if (valOffset + 4 <= buf.length && buf[idx - 3] === 0x03) {
        return buf.readInt32BE(valOffset);
      }
      return undefined;
    };

    const worldName = readAsciiValueAfterTag("LevelName");
    const worldVersion = readAsciiValueAfterTag("Name");
    const dataVersion = readIntValueAfterTag("DataVersion");
    return { worldName, worldVersion, dataVersion };
  } catch {
    return {};
  }
}

export interface ScoredWorldCandidate {
  worldDir: string;
  score: number;
  hasLevelDat: boolean;
  detectedName: string;
  detectedFiles: string[];
}

export async function locateMinecraftWorldFolder(rootDir: string): Promise<ScoredWorldCandidate | null> {
  const candidates: ScoredWorldCandidate[] = [];

  const evaluateDir = async (dir: string, depth = 0) => {
    if (depth > 8) return;
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const lowerNames = entries.map((e) => e.name.toLowerCase());
      let score = 0;
      let hasLevelDat = false;

      const hasLevelDatFile =
        lowerNames.includes("level.dat") ||
        lowerNames.includes("level.dat_old") ||
        lowerNames.includes("level.dat_mcr");
      if (hasLevelDatFile) {
        score += 50;
        hasLevelDat = true;
      }

      const regionEntry = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === "region");
      if (regionEntry) {
        score += 60;
        try {
          const regionEntries = await fs.readdir(path.join(dir, regionEntry.name));
          if (regionEntries.some((f) => f.toLowerCase().endsWith(".mca") || f.toLowerCase().endsWith(".mcr"))) {
            score += 40;
          }
        } catch {}
      }

      if (entries.some((e) => e.name.toLowerCase().endsWith(".mca") || e.name.toLowerCase().endsWith(".mcr"))) {
        score += 60;
      }

      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "data")) score += 25;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "datapacks")) score += 25;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "advancements")) score += 25;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "entities")) score += 25;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "poi")) score += 25;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "playerdata")) score += 20;
      if (entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "stats")) score += 20;
      if (
        entries.some(
          (e) =>
            e.isDirectory() &&
            (e.name.toLowerCase() === "dim1" ||
              e.name.toLowerCase() === "dim-1" ||
              e.name.toLowerCase() === "dimensions")
        )
      ) {
        score += 30;
      }
      if (lowerNames.includes("session.lock")) score += 15;
      if (lowerNames.includes("uid.dat")) score += 10;

      // Bedrock world markers
      if (
        entries.some((e) => e.isDirectory() && e.name.toLowerCase() === "db") &&
        (lowerNames.includes("levelname.txt") || hasLevelDatFile)
      ) {
        score += 70;
      }

      if (score >= 20) {
        let detectedName = path.basename(dir);
        if (dir === rootDir || detectedName.startsWith("temp_")) {
          detectedName = "world";
        }
        candidates.push({
          worldDir: dir,
          score,
          hasLevelDat,
          detectedName,
          detectedFiles: entries.map((e) => e.name),
        });
      }

      for (const entry of entries) {
        if (entry.isDirectory()) {
          await evaluateDir(path.join(dir, entry.name), depth + 1);
        }
      }
    } catch {}
  };

  await evaluateDir(rootDir, 0);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

export async function inspectServerWorld(serverId: string, fallbackVersion = "1.21.4") {
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const levelName = await getLevelName(serverDir);
  const worldDir = path.join(serverDir, levelName);
  const levelDatPath = path.join(worldDir, "level.dat");

  let worldVersion = fallbackVersion;
  let dataVersion = 0;
  let worldName = levelName;

  if (fs.existsSync(levelDatPath)) {
    try {
      const raw = await fs.readFile(levelDatPath);
      const parsed = parseLevelDatMetadata(raw);
      if (parsed.worldVersion) worldVersion = parsed.worldVersion;
      if (parsed.dataVersion) dataVersion = parsed.dataVersion;
      if (parsed.worldName) worldName = parsed.worldName;
    } catch {}
  }

  let sizeBytes = 0;
  let filesCount = 0;
  if (fs.existsSync(worldDir)) {
    const calc = async (d: string) => {
      const entries = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) await calc(full);
        else {
          filesCount++;
          const st = await fs.stat(full).catch(() => null);
          if (st) sizeBytes += st.size;
        }
      }
    };
    await calc(worldDir);
  }

  // Also list all world folders in serverDir (world, world_nether, world_the_end, custom worlds)
  const rootEntries = await fs.readdir(serverDir, { withFileTypes: true }).catch(() => []);
  const worldFolders: Array<{ name: string; active: boolean; hasLevelDat: boolean }> = [];
  for (const e of rootEntries) {
    if (!e.isDirectory()) continue;
    const subLevelDat = path.join(serverDir, e.name, "level.dat");
    const subRegion = path.join(serverDir, e.name, "region");
    if (fs.existsSync(subLevelDat) || fs.existsSync(subRegion) || e.name.startsWith("world")) {
      worldFolders.push({
        name: e.name,
        active: e.name === levelName,
        hasLevelDat: fs.existsSync(subLevelDat),
      });
    }
  }

  return {
    levelName,
    worldName,
    worldVersion,
    dataVersion,
    exists: fs.existsSync(worldDir),
    hasLevelDat: fs.existsSync(levelDatPath),
    sizeBytes,
    filesCount,
    worldFolders,
  };
}

export async function analyzeWorldArchive(serverId: string, zipRelPath: string) {
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const cleaned = String(zipRelPath || "").replace(/^\/+/, "");
  const zipFullPath = path.resolve(serverDir, cleaned);
  if (!zipFullPath.startsWith(serverDir) || !fs.existsSync(zipFullPath)) {
    throw new Error("World archive file not found in server directory");
  }

  const tempExtractDir = path.join(serverDir, `temp_analyze_${Date.now()}`);
  try {
    await extractArchive(zipFullPath, tempExtractDir);
    const detected = await locateMinecraftWorldFolder(tempExtractDir);
    if (!detected) {
      return {
        status: "invalid",
        message:
          "No Minecraft world folder found. Archive must contain world files (region, level.dat, data, or datapacks).",
      };
    }

    let worldDataVersion = 0;
    let worldName = detected.detectedName || "world";
    const levelDatPath = path.join(detected.worldDir, "level.dat");
    if (fs.existsSync(levelDatPath)) {
      const parsed = parseLevelDatMetadata(await fs.readFile(levelDatPath));
      if (parsed.dataVersion) worldDataVersion = parsed.dataVersion;
      if (parsed.worldName) worldName = parsed.worldName;
    }

    return {
      status: "valid",
      worldDataVersion,
      worldName,
      folderName: detected.detectedName,
      hasLevelDat: detected.hasLevelDat,
      detectedFiles: detected.detectedFiles.slice(0, 12),
    };
  } finally {
    await fs.remove(tempExtractDir).catch(() => {});
  }
}

export async function importWorldArchive(
  serverId: string,
  zipRelPath: string,
  targetFolderName = "world",
  autoUpdateProperties = true
) {
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const cleaned = String(zipRelPath || "").replace(/^\/+/, "");
  const zipFullPath = path.resolve(serverDir, cleaned);
  if (!zipFullPath.startsWith(serverDir) || !fs.existsSync(zipFullPath)) {
    throw new Error("Uploaded world archive not found");
  }

  const tempExtractDir = path.join(serverDir, `temp_world_${Date.now()}`);
  try {
    await extractArchive(zipFullPath, tempExtractDir);
    const detected = await locateMinecraftWorldFolder(tempExtractDir);
    if (!detected) {
      throw new Error(
        "Invalid world archive: No Minecraft world folder structure (region, level.dat, data, datapacks) found."
      );
    }

    const chosenFolderName =
      (targetFolderName || detected.detectedName || "world").trim().replace(/[/\\?%*:|"<>]/g, "-") || "world";
    const finalWorldDestination = path.join(serverDir, chosenFolderName);

    // Safety pre-import backup
    const backupDir = path.join(BACKUPS_DIR, `mc-${serverId}`);
    await fs.ensureDir(backupDir);
    const backupZipPath = path.join(
      backupDir,
      `pre_world_import_${new Date().toISOString().replace(/[:.]/g, "-")}.zip`
    );
    if (fs.existsSync(finalWorldDestination)) {
      try {
        await new Promise<void>((resolve, reject) => {
          const out = fs.createWriteStream(backupZipPath);
          const archive = archiver("zip", { zlib: { level: 6 } });
          out.on("close", () => resolve());
          archive.on("error", reject);
          archive.pipe(out);
          archive.directory(finalWorldDestination, chosenFolderName);
          archive.finalize();
        });
      } catch {}
    }

    await fs.remove(finalWorldDestination);
    await fs.ensureDir(finalWorldDestination);
    await fs.copy(detected.worldDir, finalWorldDestination);

    // Delete original uploaded zip & stale session locks
    await fs.remove(zipFullPath).catch(() => {});
    for (const lockFile of [
      path.join(finalWorldDestination, "session.lock"),
      path.join(serverDir, `${chosenFolderName}_nether`, "session.lock"),
      path.join(serverDir, `${chosenFolderName}_the_end`, "session.lock"),
    ]) {
      await fs.remove(lockFile).catch(() => {});
    }

    if (autoUpdateProperties) {
      await setLevelNameInProperties(serverDir, chosenFolderName);
    }

    return {
      success: true,
      worldFolder: chosenFolderName,
      message: `World imported into '/${chosenFolderName}' and level-name updated in server.properties.`,
    };
  } finally {
    await fs.remove(tempExtractDir).catch(() => {});
  }
}
