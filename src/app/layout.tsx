import type { Metadata, Viewport } from "next";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/+$/, "");

export const metadata: Metadata = {
  title: "Orbital Field · 轨道场",
  description:
    "Explore 20,000+ satellites, debris, and rocket bodies in 3D with live CelesTrak orbital data — positions, ground tracks, close approaches, and visible passes. 基于 CelesTrak 公开轨道数据的 20,000+ 个卫星与空间碎片的三维可视化：实时位置、星下点轨迹、交会计算与过境预测。",
  applicationName: "Orbital Field",
  keywords: [
    "satellite tracker",
    "3D globe",
    "CelesTrak",
    "TLE",
    "OMM",
    "SGP4",
    "space debris",
    "orbit visualization",
    "卫星追踪",
    "空间碎片",
    "三维地球",
    "过境预测"
  ],
  authors: [{ name: "Orbital Field" }],
  appleWebApp: {
    capable: true,
    title: "Orbital Field",
    statusBarStyle: "black-translucent"
  },
  icons: {
    icon: `${basePath}/icons/icon-192.png`,
    apple: `${basePath}/icons/icon-192.png`
  },
  openGraph: {
    title: "Orbital Field · 轨道场",
    description:
      "Real-time 3D tracker for 20,000+ satellites, debris, and rocket bodies — live CelesTrak data in your browser.",
    siteName: "Orbital Field",
    type: "website",
    locale: "zh_CN"
  },
  twitter: {
    card: "summary",
    title: "Orbital Field · 轨道场",
    description:
      "Real-time 3D tracker for 20,000+ satellites, debris, and rocket bodies."
  }
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark"
};

// The first catalog + Earth/hot textures are known at build time. Preloading
// them lets the browser fetch data while the JS bundle is still parsing,
// instead of waiting for React hydration to start the first fetch.
const snapshotMode = process.env.NEXT_PUBLIC_DATA_MODE === "snapshot";
const primaryDataHref = snapshotMode
  ? `${basePath}/data/gp/active.json`
  : `${basePath}/api/gp?group=active`;

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>
        <link
          rel="preload"
          as="fetch"
          href={primaryDataHref}
          crossOrigin="anonymous"
          fetchPriority="high"
        />
        <link rel="preload" as="image" href={`${basePath}/textures/earth_atmos_2048.webp`} crossOrigin="anonymous" fetchPriority="high" />
        <link rel="preload" as="image" href={`${basePath}/textures/earth_normal_2048.webp`} crossOrigin="anonymous" />
        <link rel="preload" as="image" href={`${basePath}/textures/earth_specular_2048.webp`} crossOrigin="anonymous" />
        <link rel="preload" as="image" href={`${basePath}/textures/earth_clouds_1024.webp`} crossOrigin="anonymous" />
        <link rel="preload" as="image" href={`${basePath}/textures/earth_night_2048.webp`} crossOrigin="anonymous" />
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
