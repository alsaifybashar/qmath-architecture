/** What the browser exposes; each property is optional because many browsers lack it (PRV-02). */
interface Env {
  navigator?: Partial<{
    connection: { type?: string; effectiveType?: string; downlink?: number };
    getBattery: () => Promise<{ level: number; charging: boolean }>;
    mediaDevices: { enumerateDevices?: () => Promise<{ kind: string }[]> };
  }>;
  screen?: Partial<{ width: number; height: number; orientation: { type?: string } }>;
  devicePixelRatio?: number;
  matchMedia?: (query: string) => { matches: boolean };
}

const settle = async <T>(work: () => Promise<T> | T | undefined): Promise<T | undefined> => {
  try {
    return await work();
  } catch {
    return undefined;
  }
};

/**
 * Device signals for analytics, collected only with `deviceSignals` consent (the caller checks). Each signal is read
 * only where the browser supports it and skipped otherwise; nothing here throws. Never an SSID, a device label or an
 * identifier: network type and speed, battery level (Chromium), orientation, the number of audio outputs the browser
 * exposes without permission, screen size, time zone and colour theme (README §11.3).
 */
export async function collectDeviceSignals(env: Env = globalThis as Env): Promise<Record<string, string | number | boolean>> {
  const nav = env.navigator;
  const [battery, outputs] = await Promise.all([
    settle(() => nav?.getBattery?.()),
    settle(async () => (await nav?.mediaDevices?.enumerateDevices?.())?.filter((d) => d.kind === 'audiooutput').length),
  ]);
  const signals: Record<string, string | number | boolean | undefined> = {
    networkType: nav?.connection?.type,
    effectiveType: nav?.connection?.effectiveType,
    downlinkMbps: nav?.connection?.downlink,
    batteryLevel: battery === undefined ? undefined : Math.round(battery.level * 100),
    charging: battery?.charging,
    orientation: env.screen?.orientation?.type,
    audioOutputs: outputs,
    screenWidth: env.screen?.width,
    screenHeight: env.screen?.height,
    pixelRatio: env.devicePixelRatio,
    timeZone: await settle(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    theme: await settle(() => (env.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : env.matchMedia ? 'light' : undefined)),
  };
  return Object.fromEntries(Object.entries(signals).filter((e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== ''));
}
