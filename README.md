# 🐣 Animal Typing Web

เกมพิมพ์คำศัพท์ภาษาอังกฤษสุดน่ารัก เล่นได้ **1–4 คน** ผ่านเบราว์เซอร์
สัตว์และคะแนนซิงก์กันแบบเรียลไทม์ด้วย WebSocket — สร้างใหม่ด้วย **Next.js + React + TypeScript**
แทนเกม Java เดิม โดยแก้ปัญหาเรื่องสถานะไม่ตรงกันและสิทธิ์การเริ่มเกมให้เด็ดขาดที่ฝั่งเซิร์ฟเวอร์

---

## ✨ ฟีเจอร์

- **Multiplayer 1–4 คน** — สร้างห้องด้วยรหัส 4 หลัก หรือเข้าร่วมด้วยรหัสจากเพื่อน
- **ซิงก์จริงทั้งห้อง** — ตำแหน่งสัตว์ คำศัพท์ คะแนน คอมโบ และเวลาถูกคำนวณที่เซิร์ฟเวอร์
  แล้ว broadcast snapshot ให้ทุกคน 20 ครั้ง/วินาที
- **เฉพาะ Host เริ่มเกมได้** — ตรวจสอบที่เซิร์ฟเวอร์จริง ไม่ใช่แค่ซ่อนปุ่มใน UI
- **ล็อกปุ่มเริ่มเกม** — กดแล้วขึ้น “กำลังเริ่มเกม...” พร้อมนับถอยหลัง 5 วินาที กดซ้ำไม่ได้
- **แย่งคำเดียวกันได้** — คำแรกที่ถึงเซิร์ฟเวอร์ก่อนได้คะแนน คนที่ช้ากว่าได้รับ feedback ว่าพลาด
- **คอมโบ** — ตอบถูกต่อเนื่องได้คะแนนโบนัส (สูงสุด +10 ต่อคำ)
- **Host transfer** — ถ้า Host ออก คนถัดไปได้เป็น Host อัตโนมัติ
- **Ranked Matchmaking** — ค้นหาแมตช์ 2/3/4 คน แยกคะแนนแรงก์ ยืนยันก่อนเข้าแข่ง และดูตารางอันดับแต่ละหมวดได้
- **ดีไซน์ภาษาไทย** — ธีมทุ่งหญ้า/ฟาร์มแบบ Glassmorphism, sprite animation, confetti, responsive
- **เสียงเอฟเฟกต์** — สังเคราะห์ด้วย Web Audio API ทั้งหมด (ปุ่ม, hover, พิมพ์, ตอบถูก/ผิด,
  นับถอยหลัง, เริ่มเกม, จบเกม) พร้อมปุ่มปิดเสียงที่จำค่าไว้
- **ไม่ต้องใช้ไฟล์เสียง** — ลดปัญหา asset/licensing และโหลดเร็ว

---

## 🚀 เริ่มใช้งาน

### สิ่งที่ต้องมี

- Node.js **20 ขึ้นไป** (พัฒนาและทดสอบด้วย Node 24)
- npm 10 ขึ้นไป

### ติดตั้งและรันโหมดพัฒนา

```bash
cd E:\ProjectAnimalTyping-Web
npm install
npm run dev
```

เปิด <http://localhost:3000>

เปลี่ยนพอร์ตได้:

```powershell
$env:PORT=3100; npm run dev
```

### รันโหมด production

```bash
npm run build
npm start
```

ค่าเริ่มต้นเซิร์ฟเวอร์ฟังที่ `0.0.0.0:3000` จึงเปิดให้เครื่องอื่นในวง LAN เข้าเล่นได้
(เซิร์ฟเวอร์จะพิมพ์ URL ของ Network ให้ตอนเริ่มทำงาน)

### เล่นกับเพื่อนในวง LAN

1. Host รันเซิร์ฟเวอร์แล้วเปิดเกมจากเครื่องตัวเอง
2. ดู URL `Network: http://<ip>:<port>` ใน terminal แล้วส่งให้เพื่อน
3. เพื่อนเปิด URL นั้น กรอกชื่อ + เลือกอวาตาร์ แล้วกด **เข้าร่วมห้อง**
4. Host กด **สร้างห้องใหม่** จะได้รหัส 4 หลัก — ส่งรหัสให้เพื่อนกรอก
5. Host เลือกเวลา (1/3/5 นาที) แล้วกด **เริ่มเกม**
6. พิมพ์คำบนป้ายเหนือหัวสัตว์ให้ตรง แล้วกด **Enter** หรือ **ส่ง**
   — คำแรกที่ถูกต้องได้คะแนน

> ถ้าเครื่องอื่นเข้าไม่ได้ ให้ตรวจ Windows Firewall อนุญาต Node.js ใน Private network
> และตรวจว่าใช้ IP ของเครื่องที่รันเซิร์ฟเวอร์จริง

---

## 🎮 กติกาและคะแนน

| รายการ | รายละเอียด |
| --- | --- |
| เวลาเกม | 1, 3 หรือ 5 นาที (Host เลือก) |
| จำนวนผู้เล่น | 1–4 คน |
| คะแนนต่อคำ | `10 + min(streak - 1, 5) × 2` |
| คอมโบ | ตอบถูกติดกันเพิ่มขึ้นทีละ 1; ตอบผิดรีเซ็ตเป็น 0 |
| ผู้ชนะ | คะแนนสูงสุด (ถ้าคะแนนเท่ากันถือว่าชนะร่วมกัน; ตารางเรียงตามคะแนนแล้วจำนวนคำที่ถูก) |
| สัตว์ | ลูกเจี๊ยบ, ห่านจอมโวย, หมูน้อย — เดินจากขวาไปซ้าย |
| จำนวนสัตว์สูงสุด | 10 ตัวพร้อมกัน, เกิดเร็วขึ้นเมื่อเวลาเหลือน้อย |

หลังจบเกม Host กด **เล่นอีกครั้ง** เพื่อกลับห้องรอและเริ่มรอบใหม่
(ผู้เล่นคนอื่นจะเห็นปุ่มรอ Host)

### Ranked Match

- เลือกค้นหาแมตช์แบบ 2, 3 หรือ 4 คน แต่ละแบบมีเรตติ้งและอันดับแยกกัน
- ระบบจะพยายามจับคู่ผู้เล่นที่เรตติ้งใกล้กัน และขยายช่วงเรตติ้งเมื่อรอนานขึ้น
- เมื่อเจอคู่แข่ง ทุกคนมีเวลา 20 วินาทีกดยืนยัน หากมีคนปฏิเสธหรือไม่ตอบ แมตช์นั้นจะยกเลิก ผู้ที่ยืนยันแล้วจะกลับเข้าคิว
- คะแนนแรงก์คำนวณหลังจบเกมด้วย Elo และแสดงอันดับ 50 คนแรกต่อหมวด
- ต้องสมัครหรือเข้าสู่ระบบด้วยชื่อที่แสดงในเกมและรหัสผ่านก่อนเข้า Ranked; ชื่อแสดงต้องไม่ซ้ำ และเก็บรหัสผ่านเป็น hash
- แรงก์ผูกกับบัญชี จึงใช้คะแนนเดิมได้เมื่อเข้าสู่ระบบบัญชีเดิมจากอุปกรณ์อื่น

---

## 🏗️ สถาปัตยกรรม

```
Browser (React 19)
   │  HTTP  → Next.js App Router (หน้าเดียว)
   │  WS    → ws://<host>/ws  (JSON messages)
   ▼
Custom Node server (server.mjs)
   ├─ Next.js request handler (dev HMR / production)
   └─ WebSocket game server
        ├─ rooms: Map<code, Room>
        ├─ authoritative state: players, scores, animals, phase, timers
        ├─ game loop 50ms: movement, spawn, countdown, end game
        └─ broadcasts full room snapshot 20Hz
```

### ทำไมต้อง custom server

Next.js route handlers ไม่รองรับ WebSocket แบบยาว จึงใช้ `server.mjs` สร้าง HTTP server
แล้วต่อ `WebSocketServer` เข้ากับ path `/ws` โดยใช้ `noServer: true` และ route upgrade request เอง
เพื่อไม่ให้ไปตัดขาด HMR WebSocket ของ Next (`/_next/hmr`) ในโหมดพัฒนา

### หลักการซิงก์

- **เซิร์ฟเวอร์เป็นเจ้าของสถานะแต่เพียงผู้เดียว** — client ส่งได้แค่ intention
  (`create`, `join`, `start`, `type`, `restart`, ...)
- ทุกครั้งที่สถานะเปลี่ยน เซิร์ฟเวอร์ส่ง `room` snapshot เต็มก้อนให้ทุกคนในห้อง
- client ไม่เดาตำแหน่งหรือคะแนนเอง — แค่ render snapshot ล่าสุด
  พร้อม CSS transition 0.07s ให้สัตว์ดูเดินลื่น
- การแย่งคำเดียวกันตัดสินที่ event loop ของ Node: คำแรกที่เข้ามาจะลบสัตว์ออกจากห้องทันที
  คำที่ตามมาจะไม่พบสัตว์ตัวนั้นและได้ feedback ว่าผิด

### วงจรห้อง

```
lobby ──(Host กด start)──> starting (5 วิ) ──> playing ──(หมดเวลา)──> ended
  ▲                                                                      │
  └──────────────────── Host กด restart ────────────────────────────────┘
```

- เข้าร่วมห้องได้เฉพาะตอน `lobby` และห้องยังไม่เต็ม
- `starting` / `playing` / `ended` ปฏิเสธผู้เล่นใหม่
- Host ออกเมื่อไร ผู้เล่นที่เหลือ slot น้อยที่สุดได้เป็น Host ทันที

---

## 📁 โครงสร้างโปรเจกต์

```
E:\ProjectAnimalTyping-Web
├─ server.mjs                 # HTTP + WebSocket game server (authoritative)
├─ server/
│  └─ words.mjs               # คลังคำศัพท์
├─ scripts/
│  └─ ws-smoke.mjs            # ทดสอบ protocol/game logic ฝั่งเซิร์ฟเวอร์
├─ src/
│  ├─ app/
│  │  ├─ layout.tsx           # metadata + ฟอนต์ Kanit / Noto Sans Thai
│  │  ├─ page.tsx             # หน้าเกม
│  │  └─ globals.css          # ธีม, layout, animation, responsive ทั้งหมด
│  ├─ components/
│  │  ├─ GameApp.tsx          # routing ระหว่างหน้าจอ + connection overlay
│  │  ├─ MainMenu.tsx         # สร้าง/เข้าห้อง + โปรไฟล์
│  │  ├─ Lobby.tsx            # ห้องรอ, รหัสห้อง, ตั้งเวลา, ปุ่มเริ่มเกม
│  │  ├─ GameScreen.tsx       # สนามเกม, timer, คะแนน, ช่องพิมพ์, results
│  │  ├─ AnimalSprite.tsx     # sprite sheet + ป้ายคำ + ไฮไลต์คำที่พิมพ์
│  │  ├─ AvatarPicker.tsx
│  │  ├─ SfxButton.tsx        # ปุ่มพร้อมเสียง click/hover
│  │  ├─ SoundToggle.tsx
│  │  └─ Toast.tsx
│  ├─ hooks/
│  │  └─ useGameSocket.ts     # connection, reconnect, messages, actions, SFX
│  └─ lib/
│     ├─ protocol.ts          # shared types/constants/helpers
│     └─ sound.ts             # Web Audio SFX engine
└─ public/
   ├─ favicon.svg
   └─ images/                 # พื้นหลัง + sprite sheets (คัดจากโปรเจกต์เดิม)
```

---

## 🧪 การทดสอบ

### Smoke test ฝั่งเซิร์ฟเวอร์

รันเซิร์ฟเวอร์ไว้ก่อน (เช่น `npm run dev`) แล้วเปิด terminal อีกหน้าต่าง:

```bash
npm run smoke
# หรือกำหนด URL เอง
node scripts/ws-smoke.mjs ws://localhost:3100/ws
```

ชุดทดสอบนี้ตรวจ 14 ข้อ:

- สร้างห้องได้รหัส 4 หลัก / ผู้เล่นคนที่สองเข้าห้องได้
- ห้องรับผู้เล่นได้ 4 คน และคนที่ 5 ถูกปฏิเสธ
- ผู้เล่นที่ไม่ใช่ Host สั่ง start ถูกปฏิเสธ
- Host เริ่มเกมแล้วเข้าสู่ countdown 5 วินาที
- ผู้เล่นใหม่เข้าไม่ได้หลังเกมเริ่ม
- เกมเริ่มพร้อมสัตว์ 3 ตัว โดยมีตัวที่มองเห็นได้ทันที
- snapshot สัตว์ตรงกันระหว่าง client
- แย่งคำเดียวกันแล้วมีผู้ชนะคนเดียว คนแพ้ได้ feedback
- คะแนนซิงก์ตรงกัน
- Host ออกแล้วสิทธิ์ Host ถูกโอนให้คนที่เหลือ

### ทดสอบ UI ด้วยมือ

1. เปิดสองแท็บที่ `http://localhost:3000`
2. แท็บแรกสร้างห้อง, แท็บที่สอง join ด้วยรหัส
3. ตรวจว่าแท็บที่สองไม่เห็นปุ่มเริ่มเกม
4. Host กดเริ่ม → ทั้งสองแท็บเห็น “กำลังเริ่มเกม...” และปุ่มถูกล็อก
5. ระหว่างเล่น ตรวจว่าสัตว์ตำแหน่ง/คำ/คะแนนตรงกัน
6. พิมพ์ผิด → เห็นข้อความเตือนแล้วหายไปเอง; พิมพ์ถูก → คะแนนขึ้นทั้งสองแท็บ
7. ปล่อยให้หมดเวลา → ตรวจผลและปุ่มเล่นอีกครั้ง (เฉพาะ Host)

---

## ⚙️ Environment variables

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
| --- | --- | --- |
| `PORT` | `3000` | พอร์ตของ HTTP + WebSocket |
| `HOST` | `0.0.0.0` | network interface ที่เซิร์ฟเวอร์ผูก |
| `NODE_ENV` | ถูกตั้งโดย script | `development` หรือ `production` |

---

## 🔌 Protocol โดยย่อ

ข้อความทั้งหมดเป็น JSON ผ่าน WebSocket path `/ws`

**Client → Server**

```ts
{ type: "create"; name?: string; avatar?: string }
{ type: "join"; code: string; name?: string; avatar?: string }
{ type: "profile"; name?: string; avatar?: string }
{ type: "duration"; duration: 60 | 180 | 300 }
{ type: "start" }
{ type: "type"; word: string }
{ type: "restart" }
{ type: "leave" }
```

**Server → Client**

```ts
{ type: "hello"; serverTime: number }
{ type: "joined"; selfId: string; room: RoomState }
{ type: "room"; room: RoomState }          // snapshot 20Hz
{ type: "event"; kind: "starting" | "playing" | "correct" | "gameover" | ... }
{ type: "feedback"; ok: boolean; word?: string }
{ type: "error"; message: string }
{ type: "left" }
```

ประเภทและ helper ทั้งหมดอยู่ที่ `src/lib/protocol.ts`

---

## 🛠️ แก้ปัญหาที่พบบ่อย

**เข้าเว็บได้แต่ค้างที่ “กำลังเชื่อมต่อ...”**
- ตรวจว่าเซิร์ฟเวอร์รันด้วย `npm run dev` (ไม่ใช่ `next dev` เปล่า ๆ) เพราะเกมต้องใช้ `server.mjs`
- ตรวจว่า reverse proxy ส่ง upgrade header สำหรับ path `/ws` (ถ้าใช้ Nginx ต้องตั้ง `proxy_set_header Upgrade $http_upgrade;` และ `Connection "upgrade"`)

**HMR ขึ้น error `/_next/hmr`**
- ถูกแก้แล้วด้วยการแยก `upgrade` listener เฉพาะ `/ws`
- ถ้าแก้ `server.mjs` เอง ต้อง restart เซิร์ฟเวอร์ (ไฟล์นี้ไม่ผ่าน HMR)

**เครื่องอื่นใน LAN เข้าไม่ได้**
- อนุญาต Node.js ใน Windows Firewall (Private network)
- ใช้ IP จริงของเครื่องที่รัน เช่น `http://192.168.1.10:3000` ไม่ใช่ `localhost`

**ไม่มีเสียง**
- เบราว์เซอร์อนุญาตเสียงหลังผู้ใช้มี interaction ครั้งแรก — คลิก/กดคีย์ใด ๆ ก่อน
- ตรวจปุ่ม 🔊 ที่มุมขวาบน (สถานะถูกจำใน `localStorage`)

**พอร์ตถูกใช้อยู่**
- เปลี่ยนพอร์ต: `$env:PORT=3100; npm run dev`
- หรือหา process ที่ครองพอร์ต: `Get-NetTCPConnection -LocalPort 3000 -State Listen`

---

## 📜 ที่มา

- ออกแบบและพัฒนาใหม่ทั้งหมดด้วย Next.js/React/TypeScript/WebSocket
- รูปพื้นหลังและ sprite sheet สัตว์ (`tiny-chick`, `honking-goose`, `dainty-pig`)
  คัดลอกมาจากโปรเจกต์ Java เดิม `E:\ProjectAnimalTyping`
- เสียงทั้งหมดสังเคราะห์ด้วย Web Audio API ไม่มีไฟล์เสียงในโปรเจกต์

---

สร้างด้วย ❤️ และ 🐣 — ให้การพิมพ์สนุกเหมือนเล่นเกม
