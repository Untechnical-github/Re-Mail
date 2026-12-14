// PWA のマニフェスト（/manifest.webmanifest。README §13.16）。ホーム画面・アプリとして入れられるようにする（新着通知に使う）
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Re:Mail",
    short_name: "Re:Mail",
    description: "Gmail をチャットの形で読み書きする",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#24212E",
    theme_color: "#24212E",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
