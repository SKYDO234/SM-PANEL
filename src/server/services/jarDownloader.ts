import axios from "axios";
import fs from "fs-extra";
import path from "path";

const USER_AGENT = "SM-Panel/2.0 (JTG-Engine; Minecraft Server Manager)";

async function downloadFileToTemp(url: string, targetPath: string): Promise<void> {
  await fs.ensureDir(path.dirname(targetPath));
  const tempPath = `${targetPath}.${Date.now()}.tmp`;

  try {
    const res = await axios({
      method: "GET",
      url,
      responseType: "stream",
      timeout: 120000,
      headers: { "User-Agent": USER_AGENT },
    });

    const writer = fs.createWriteStream(tempPath);
    res.data.pipe(writer);

    await new Promise<void>((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      res.data.on("error", reject);
    });

    const stat = await fs.stat(tempPath).catch(() => null);
    if (!stat || stat.size < 500 * 1024) {
      throw new Error(`Downloaded JAR is too small (${stat?.size || 0} bytes), likely invalid or error HTML.`);
    }

    await fs.move(tempPath, targetPath, { overwrite: true });
  } catch (err) {
    await fs.remove(tempPath).catch(() => {});
    throw err;
  }
}

export async function downloadJar(
  type: string = "paper",
  version: string = "1.21.4",
  targetPath: string,
  onProgress?: (msg: string) => void
): Promise<void> {
  const software = (type || "paper").toLowerCase().trim();
  const ver = (version || "1.21.4").trim();

  if (["nodejs", "node", "python", "python3"].includes(software)) {
    return;
  }

  const log = (msg: string) => {
    console.log(`[JarDownloader] ${msg}`);
    if (onProgress) onProgress(msg);
  };

  log(`Resolving ${software.toUpperCase()} (${ver}) server binary...`);

  // 1. PAPERMC (Multi-mirror fallback: Paper API v2 -> Paper Fill v3 -> Purpur -> Spigot CDN)
  if (software === "paper") {
    try {
      let targetVer = ver;
      const projRes = await axios.get("https://api.papermc.io/v2/projects/paper", {
        headers: { "User-Agent": USER_AGENT },
        timeout: 15000,
      });
      const versions: string[] = projRes.data?.versions || [];
      if (ver === "latest" && versions.length > 0) {
        targetVer = versions[versions.length - 1];
      } else if (!versions.includes(ver)) {
        const prefixMatch = versions.filter((v) => v.startsWith(ver));
        if (prefixMatch.length > 0) {
          targetVer = prefixMatch[prefixMatch.length - 1];
        } else if (ver.startsWith("26") && versions.length > 0) {
          const v26 = versions.filter((v) => v.startsWith("26"));
          if (v26.length > 0) {
            targetVer = v26[v26.length - 1];
          } else {
            throw new Error(`Paper v2 does not list ${ver}, trying Fill v3 API...`);
          }
        }
      }

      const buildsRes = await axios.get(`https://api.papermc.io/v2/projects/paper/versions/${targetVer}/builds`, {
        headers: { "User-Agent": USER_AGENT },
        timeout: 15000,
      });
      const builds = buildsRes.data?.builds || [];
      if (builds.length > 0) {
        const latestBuild = builds[builds.length - 1];
        const buildNum = latestBuild.build;
        const fileName = latestBuild.downloads?.application?.name || `paper-${targetVer}-${buildNum}.jar`;
        const dlUrl = `https://api.papermc.io/v2/projects/paper/versions/${targetVer}/builds/${buildNum}/downloads/${fileName}`;
        log(`Downloading Paper ${targetVer} (build #${buildNum}) from PaperMC API v2...`);
        await downloadFileToTemp(dlUrl, targetPath);
        log(`Successfully downloaded ${fileName}!`);
        return;
      }
    } catch (e: any) {
      log(`PaperMC v2 lookup warning: ${e.message}. Trying PaperMC Fill v3 API...`);
    }

    // Fallback 1B: PaperMC Fill v3 API
    try {
      let fillTargetVer = ver;
      if (ver === "latest" || ver === "26.3" || ver === "26.2" || ver === "26.1") {
        const projRes = await axios.get("https://fill.papermc.io/v3/projects/paper", {
          headers: { "User-Agent": USER_AGENT },
          timeout: 15000,
        });
        const vMap = projRes.data?.versions || {};
        const v26List: string[] = vMap["26.1"] || [];
        if (ver.startsWith("26") && !v26List.includes(ver) && v26List.length > 0) {
          fillTargetVer = v26List[0];
        } else if (ver === "latest") {
          const allMajors = Object.keys(vMap);
          if (allMajors.length > 0 && Array.isArray(vMap[allMajors[0]]) && vMap[allMajors[0]].length > 0) {
            fillTargetVer = vMap[allMajors[0]][0];
          }
        }
      }

      const v3Res = await axios.get(`https://fill.papermc.io/v3/projects/paper/versions/${fillTargetVer}/builds`, {
        headers: { "User-Agent": USER_AGENT },
        timeout: 15000,
      });
      const builds = Array.isArray(v3Res.data) ? v3Res.data : v3Res.data?.builds || [];
      if (builds.length > 0) {
        const stableBuild = builds.find((b: any) => b.channel === "STABLE") || builds[0];
        const dlUrl = stableBuild?.downloads?.["server:default"]?.url;
        if (dlUrl) {
          log(`Downloading Paper ${fillTargetVer} (build #${stableBuild.id}) from Fill v3...`);
          await downloadFileToTemp(dlUrl, targetPath);
          log(`Successfully downloaded Paper ${fillTargetVer}!`);
          return;
        }
      }
    } catch (e: any) {
      log(`PaperMC Fill v3 fallback warning: ${e.message}`);
    }

    // Fallback 1C: Purpur mirror for same version
    try {
      const purpurUrl = `https://api.purpurmc.org/v2/purpur/${ver}/latest/download`;
      log(`Trying PurpurMC compatible build for ${ver}...`);
      await downloadFileToTemp(purpurUrl, targetPath);
      log(`Downloaded Purpur-compatible JAR for ${ver}.`);
      return;
    } catch {}

    // Fallback 1D: GetBukkit CDN for legacy versions (e.g. 1.8.8, 1.12.2)
    try {
      const legacyUrl = `https://cdn.getbukkit.org/spigot/spigot-${ver}.jar`;
      log(`Trying legacy Spigot mirror for ${ver}...`);
      await downloadFileToTemp(legacyUrl, targetPath);
      log(`Downloaded legacy Spigot JAR for ${ver}.`);
      return;
    } catch {}
  }

  // 2. PURPUR
  if (software === "purpur") {
    let targetVer = ver;
    if (ver === "latest" || ver.startsWith("26")) {
      try {
        const pRes = await axios.get("https://api.purpurmc.org/v2/purpur", {
          headers: { "User-Agent": USER_AGENT },
          timeout: 15000,
        });
        const pVers: string[] = pRes.data?.versions || [];
        if (pVers.length > 0 && !pVers.includes(ver)) {
          targetVer = pVers[pVers.length - 1];
        }
      } catch {}
    }
    const dlUrl = `https://api.purpurmc.org/v2/purpur/${targetVer}/latest/download`;
    log(`Downloading Purpur ${targetVer}...`);
    await downloadFileToTemp(dlUrl, targetPath);
    log(`Successfully downloaded Purpur ${targetVer}!`);
    return;
  }

  // 3. VANILLA (Mojang Official Manifest)
  if (software === "vanilla") {
    const manifestRes = await axios.get("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json", {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const latestRelease = manifestRes.data?.latest?.release || "1.21.4";
    const targetVer = ver === "latest" || ver.startsWith("26") ? latestRelease : ver;
    const entry =
      (manifestRes.data?.versions || []).find((v: any) => v.id === targetVer) ||
      (manifestRes.data?.versions || []).find((v: any) => v.id === latestRelease);

    if (!entry?.url) {
      throw new Error(`Vanilla version ${ver} not found in Mojang manifest.`);
    }

    const verMeta = await axios.get(entry.url, { headers: { "User-Agent": USER_AGENT }, timeout: 15000 });
    const serverDlUrl = verMeta.data?.downloads?.server?.url;
    if (!serverDlUrl) {
      throw new Error(`No server JAR download found for Vanilla ${entry.id}.`);
    }

    log(`Downloading official Mojang Vanilla ${entry.id} server.jar...`);
    await downloadFileToTemp(serverDlUrl, targetPath);
    log(`Successfully downloaded Vanilla ${entry.id}!`);
    return;
  }

  // 4. FABRIC (FabricMC Meta API v2 Direct Executable Server Launcher JAR)
  if (software === "fabric") {
    let targetVer = ver;
    const gameRes = await axios.get("https://meta.fabricmc.net/v2/versions/game", {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const stableGames = (gameRes.data || []).filter((g: any) => g.stable);
    if (ver === "latest" || ver.startsWith("26") || !(gameRes.data || []).some((g: any) => g.version === ver)) {
      targetVer = stableGames[0]?.version || "1.21.4";
    }

    const loaderRes = await axios.get(`https://meta.fabricmc.net/v2/versions/loader/${targetVer}`, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const loaderVer = loaderRes.data?.[0]?.loader?.version;

    const instRes = await axios.get("https://meta.fabricmc.net/v2/versions/installer", {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const installerVer =
      (instRes.data || []).find((i: any) => i.stable)?.version || instRes.data?.[0]?.version || "1.0.1";

    if (!loaderVer) {
      throw new Error(`No Fabric loader available for Minecraft ${targetVer}.`);
    }

    const dlUrl = `https://meta.fabricmc.net/v2/versions/loader/${targetVer}/${loaderVer}/${installerVer}/server/jar`;
    log(`Downloading Fabric ${targetVer} (loader ${loaderVer})...`);
    await downloadFileToTemp(dlUrl, targetPath);
    log(`Successfully downloaded Fabric server JAR!`);
    return;
  }

  // 5. SPIGOT / BUKKIT / FORGE / NEOFORGE
  if (software === "spigot" || software === "bukkit" || software === "forge" || software === "neoforge") {
    try {
      const dlUrl = `https://cdn.getbukkit.org/spigot/spigot-${ver}.jar`;
      log(`Downloading Spigot ${ver} from GetBukkit CDN...`);
      await downloadFileToTemp(dlUrl, targetPath);
      log(`Successfully downloaded Spigot ${ver}!`);
      return;
    } catch {
      log(`${software.toUpperCase()} direct mirror unavailable for ${ver}, falling back to PaperMC compatible engine...`);
      await downloadJar("paper", ver, targetPath, onProgress);
      return;
    }
  }

  // 6. VELOCITY PROXY
  if (software === "velocity") {
    const projRes = await axios.get("https://api.papermc.io/v2/projects/velocity", {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const versions: string[] = projRes.data?.versions || [];
    const targetVer = ver === "latest" || !versions.includes(ver) ? versions[versions.length - 1] : ver;

    const buildsRes = await axios.get(`https://api.papermc.io/v2/projects/velocity/versions/${targetVer}/builds`, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 15000,
    });
    const builds = buildsRes.data?.builds || [];
    const latestBuild = builds[builds.length - 1];
    const buildNum = latestBuild.build;
    const fileName = latestBuild.downloads?.application?.name || `velocity-${targetVer}-${buildNum}.jar`;
    const dlUrl = `https://api.papermc.io/v2/projects/velocity/versions/${targetVer}/builds/${buildNum}/downloads/${fileName}`;

    log(`Downloading Velocity ${targetVer} (build #${buildNum})...`);
    await downloadFileToTemp(dlUrl, targetPath);
    log(`Successfully downloaded Velocity ${targetVer}!`);
    return;
  }

  // 7. BUNGEECORD / WATERFALL PROXY
  if (software === "bungeecord" || software === "waterfall") {
    try {
      const projRes = await axios.get("https://api.papermc.io/v2/projects/waterfall", {
        headers: { "User-Agent": USER_AGENT },
        timeout: 15000,
      });
      const versions: string[] = projRes.data?.versions || [];
      const targetVer = versions[versions.length - 1];
      const buildsRes = await axios.get(`https://api.papermc.io/v2/projects/waterfall/versions/${targetVer}/builds`, {
        headers: { "User-Agent": USER_AGENT },
        timeout: 15000,
      });
      const builds = buildsRes.data?.builds || [];
      const latestBuild = builds[builds.length - 1];
      const fileName = latestBuild.downloads?.application?.name;
      const dlUrl = `https://api.papermc.io/v2/projects/waterfall/versions/${targetVer}/builds/${latestBuild.build}/downloads/${fileName}`;
      log(`Downloading Waterfall/BungeeCord proxy (${targetVer})...`);
      await downloadFileToTemp(dlUrl, targetPath);
      log(`Successfully downloaded proxy JAR!`);
      return;
    } catch {
      const jenkinsUrl =
        "https://ci.md-5.net/job/BungeeCord/lastSuccessfulBuild/artifact/bootstrap/target/BungeeCord.jar";
      log(`Downloading BungeeCord from md-5 Jenkins...`);
      await downloadFileToTemp(jenkinsUrl, targetPath);
      return;
    }
  }

  // Default fallback: only delegate to paper if software wasn't already paper!
  if (software !== "paper") {
    await downloadJar("paper", ver, targetPath, onProgress);
    return;
  }

  throw new Error(
    `Unable to reach PaperMC/Purpur/Spigot download mirrors for ${type} ${version}. Check outbound internet access or upload server.jar manually.`
  );
}
