import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import PwaRegister from "@/components/PwaRegister";
import AnalyticsTracker from "@/components/AnalyticsTracker";
import { TourProvider } from "@/components/TourProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// ตั้งค่า Viewport และสีแถบสถานะให้กลืนกับพื้นหลัง #080d1a ของแอป
export const viewport: Viewport = {
  themeColor: "#080d1a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// กำหนด Title, รายละเอียด, การตั้งค่า PWA และ Icon จากโฟลเดอร์ public
export const metadata: Metadata = {
  title: "A.X.O.N. Improviso | Intelligent Music Practice Node",
  description: "ระบบวิเคราะห์การซ้อมดนตรีอัจฉริยะ ตรวจจับ Onset Precision และ Tempo Stability",
  applicationName: "AXON",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "AXON",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/Logo.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [
      { url: "/Logo.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

// จุดสำคัญ: ต้องมี export default function ที่รับ children เสมอ
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body
        suppressHydrationWarning
        className="min-h-full flex flex-col bg-[#080d1a] text-white"
      >
        <PwaRegister />
        <AnalyticsTracker />
        <TourProvider>{children}</TourProvider>
      </body>
    </html>
  );
}