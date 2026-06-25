# TikTok Downloader (Next.js)

Web app cho phép nhập TikTok username và chọn folder trên máy để tải video về thẳng folder đó qua File System Access API.

## Setup

```bash
npm install
npm run dev
```

Mở http://localhost:3000 (Chrome/Edge/Opera).

## Cấu hình API

Set biến môi trường `NEXT_PUBLIC_API_BASE` trong `.env.local` (xem `.env.example`):

```
NEXT_PUBLIC_API_BASE=https://4135-207-148-68-253.ngrok-free.app
```

Người dùng cuối có thể override runtime trong **Tùy chọn nâng cao → API Base URL** (giá trị được lưu vào `localStorage`, ưu tiên hơn env).

## Yêu cầu trình duyệt

- Chrome / Edge / Opera (Chromium) — Firefox/Safari không hỗ trợ File System Access API.
- HTTPS hoặc `localhost`.
