import type { Metadata, Viewport } from "next";
import "./globals.css";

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
  themeColor: "#050713",
  colorScheme: "dark"
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
