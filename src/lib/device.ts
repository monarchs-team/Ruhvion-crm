export interface Device {
  type: "Computer" | "Phone" | "Tablet" | "Unknown";
  system: string;
  browser: string;
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\/(\d+)/, "Edge"], [/(?:OPR|Opera)\/(\d+)/, "Opera"], [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"], [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"], [/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari/, "Safari"],
];

/** What a browser says about itself. It can't tell Windows 10 from 11, and newer phones leave out their model. */
export function readDevice(userAgent: string | null | undefined): Device {
  const ua = (userAgent || "").slice(0, 500);
  const found = BROWSERS.map(([pattern, name]) => ({ name, match: pattern.exec(ua) })).find((b) => b.match);
  const browser = found ? `${found.name} ${found.match![1]}` : "Unknown browser";
  if (/iPhone/.test(ua)) return { type: "Phone", system: "iPhone", browser };
  if (/iPad/.test(ua)) return { type: "Tablet", system: "iPad", browser };
  if (/Android/.test(ua)) {
    const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua)?.[1]?.trim();
    return { type: /Mobile/.test(ua) ? "Phone" : "Tablet", system: model && model !== "K" ? `Android (${model.slice(0, 40)})` : "Android", browser };
  }
  if (/Windows/.test(ua)) return { type: "Computer", system: "Windows", browser };
  if (/CrOS/.test(ua)) return { type: "Computer", system: "ChromeOS", browser };
  if (/Macintosh|Mac OS X/.test(ua)) return { type: "Computer", system: "Mac", browser };
  if (/Linux/.test(ua)) return { type: "Computer", system: "Linux", browser };
  return { type: "Unknown", system: "Unknown device", browser };
}
