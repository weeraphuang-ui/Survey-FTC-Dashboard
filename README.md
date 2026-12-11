# Survey Tracker NEA R6

เว็บแอปดูข้อมูลไซต์ Survey จาก Google Sheet **Work Tracking** มีแผนที่ดาวเทียม ค้นหาไซต์ นำทางด้วย Google Maps หน้าสรุปงาน และระบบ Login
ข้อมูลการจ่ายเงินแสดงเฉพาะบัญชีที่มีสิทธิ์ **admin** เท่านั้น ระบบตัดข้อมูลส่วนนี้ออกที่ฝั่งเซิร์ฟเวอร์ (Cloudflare) ก่อนส่งให้ผู้ใช้ทั่วไป

```
Google Sheet ──(Apps Script + API_KEY)──> Cloudflare Pages Functions ──(Login + ตัดข้อมูลเงิน)──> หน้าเว็บ
```

## โครงสร้างไฟล์
| ไฟล์ | หน้าที่ |
|---|---|
| `public/index.html` | หน้าเว็บ (Login, แผนที่, สรุป, ตาราง) |
| `functions/api/*.js` | API: login, logout, me, password, users, data |
| `src/worker.js`, `wrangler.jsonc` | สำหรับรันแบบ Cloudflare Worker |
| `lib/auth.js` | ตรวจรหัสผ่านและ session |
| `apps-script/Code.gs` | โค้ดสำหรับวางใน Google Apps Script |
| `tools/generate-key.html` | สร้าง API_KEY (เปิดในเครื่อง) |

---

## ขั้นที่ 1: ตั้งค่า Google Apps Script (ทำครั้งเดียว)
1. เปิดไฟล์ `tools/generate-key.html` ในเบราว์เซอร์ → copy ค่า API_KEY เก็บไว้
2. เปิด Google Sheet → **ส่วนขยาย (Extensions) > Apps Script**
3. ลบโค้ดเดิม วางโค้ดจาก `apps-script/Code.gs` แล้วกดบันทึก
4. ไปที่ **การตั้งค่าโปรเจกต์ (⚙️) > Script Properties > Add** ตั้ง Property = `API_KEY`, Value = ค่าจากข้อ 1
5. กด **Deploy > New deployment** เลือกประเภท **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - กด Deploy แล้วอนุญาตสิทธิ์ → copy **Web app URL** (ลงท้ายด้วย `/exec`)
6. ทดสอบ: เปิด `URL/exec?key=API_KEY` ในเบราว์เซอร์ ต้องเห็นข้อมูล JSON ถ้าไม่ใส่ key ต้องเห็น `unauthorized`

> ถ้าแก้โค้ด Apps Script ภายหลัง ต้อง **Deploy > Manage deployments > Edit > New version** ทุกครั้ง

## ขั้นที่ 2: วางไฟล์บน GitHub
1. สร้าง repository ใหม่ (แนะนำ **Private**)
2. อัปโหลดไฟล์และโฟลเดอร์ทั้งหมด (โฟลเดอร์ `functions`, `lib`, `public` ต้องอยู่ชั้นนอกสุดของ repo)

## ขั้นที่ 3: สร้าง Cloudflare Pages
1. Cloudflare Dashboard → **Workers & Pages > Create > Pages > Connect to Git** → เลือก repo
2. Build settings: Framework preset **None**, Build command *(เว้นว่าง)*, Build output directory **public**
3. กด Save and Deploy

## ขั้นที่ 4: สร้างที่เก็บบัญชีผู้ใช้ (KV) และตั้งตัวแปร
1. **Storage & Databases > KV > Create** ตั้งชื่อ `survey-tracker-users`
2. กลับไปที่โปรเจกต์ Pages → **Settings > Bindings > Add > KV namespace**
   - Variable name: **USERS_KV** (ต้องสะกดตามนี้)
   - KV namespace: `survey-tracker-users`
3. **Settings > Variables and Secrets** เพิ่ม (เลือกแบบ Secret):

| ชื่อ | ค่า |
|---|---|
| `APPS_SCRIPT_URL` | Web app URL จากขั้นที่ 1 |
| `APPS_SCRIPT_KEY` | API_KEY จากขั้นที่ 1 |
| `CACHE_SECONDS` | (ไม่บังคับ) เวลาเก็บแคชข้อมูล ค่าเริ่มต้น 60 วินาที |

4. **Deployments > Retry deployment** (การตั้งค่าจะมีผลหลัง deploy ใหม่เท่านั้น)

## ขั้นที่ 5: Login ครั้งแรก
1. เปิด `https://<ชื่อโปรเจกต์>.pages.dev`
2. Login ด้วย **Admin / 123456** → ระบบบังคับตั้งรหัสผ่านใหม่ทันที (อย่างน้อย 8 ตัว)
3. ทำขั้นนี้ทันทีหลัง deploy เพราะรหัส 123456 ใช้ได้เฉพาะตอนที่ยังไม่มีบัญชีใดในระบบ หลังตั้งรหัสใหม่แล้วรหัส 123456 จะใช้ไม่ได้อีก

## การจัดการบัญชี (เมนู ตั้งค่า)
- **บัญชีของฉัน**: ทุกคนเปลี่ยนรหัสผ่านตัวเองได้
- **เพิ่มผู้ใช้ / จัดการบัญชีผู้ใช้**: เห็นเฉพาะ Admin
  - เพิ่มผู้ใช้: ระบบสร้างรหัสชั่วคราวให้ → ส่งให้ผู้ใช้ → ผู้ใช้ถูกบังคับเปลี่ยนรหัสตอน Login ครั้งแรก
  - แก้ชื่อ / เปลี่ยนสิทธิ์ (ทีมงาน ↔ Admin)
  - รีเซ็ตรหัส: ได้รหัสชั่วคราวใหม่ ผู้ใช้คนนั้นถูกออกจากระบบทุกเครื่องทันที
  - ลบผู้ใช้ (ลบตัวเอง หรือ Admin คนสุดท้ายไม่ได้)
- สิทธิ์ **Admin** เห็นข้อมูลการจ่ายเงินและจัดการบัญชีได้ / **ทีมงาน** เห็นเฉพาะสถานะงาน

> ถ้าลืมรหัส Admin และไม่มี Admin คนอื่น: ไปที่ KV `survey-tracker-users` ลบ key `users` แล้ว Login ด้วย Admin / 123456 ใหม่ (บัญชีทั้งหมดจะถูกล้าง)

---
## ถ้าโปรเจกต์ Cloudflare เป็น Worker (ที่อยู่เว็บลงท้าย .workers.dev)
repo นี้รันบน Worker ได้ด้วยไฟล์ `wrangler.jsonc` + `src/worker.js`
1. **Storage & Databases > KV > Create** ชื่อ `survey-tracker-users` → copy **ID**
2. ใน GitHub แก้ไฟล์ `wrangler.jsonc` ใส่ ID แทน `PASTE_KV_NAMESPACE_ID_HERE` (และเช็ก `name` ให้ตรงกับชื่อ Worker)
3. Worker → **Settings > Variables and Secrets** เพิ่ม `APPS_SCRIPT_URL` และ `APPS_SCRIPT_KEY` แบบ **Secret**
4. Worker → **Settings > Build**: Build command เว้นว่าง, Deploy command `npx wrangler deploy`, Root directory `/`
5. Commit ไฟล์ใน GitHub → Cloudflare deploy ให้อัตโนมัติ → Login ด้วย Admin / 123456

> ถ้าจะเปลี่ยนไปใช้ Pages แทน ให้ลบ `wrangler.jsonc` ออกจาก repo

## การใช้งาน
- **แผนที่**: สลับ ดาวเทียม/แผนที่ถนน, เลือกป้ายบนหมุด (Site, DU Name, ทีม, Admin, Lot, แผน Survey, สถานะ), ปุ่ม ◎ ตำแหน่งฉัน
- **แตะหมุด** → ปุ่ม **นำทางด้วย Google Maps** (บนมือถือจะเปิดแอป Google Maps), เปิดใน Google Maps, คัดลอกพิกัด
- **สรุป**: ความคืบหน้า Lot, งานใน 7 วัน, งานที่ต้องตาม, ภาระงาน Admin Report, ทีมช่าง, การจ่ายเงิน (admin เท่านั้น)
- ข้อมูลรีเฟรชอัตโนมัติทุก 2 นาที หรือกด ↻ รีเฟรช

### สถานะไซต์คำนวณจากคอลัมน์ในชีต
| สถานะ | เงื่อนไข |
|---|---|
| จ่ายครบ | มี 2nd Pay Date |
| Report ผ่าน / ไม่ผ่าน | Report Status = Pass / Fail |
| ส่ง Report แล้ว | มี Actual Submit Report |
| Survey แล้ว | มี Actual Survey Date |
| เลยแผน Survey | Plan Date ผ่านไปแล้วแต่ยังไม่มี Actual |
| รอ Survey | มี Plan Date ในอนาคต |
| ยังไม่มีแผน | ไม่มี Plan Date |

> ชื่อหัวคอลัมน์ในชีตต้องคงเดิม (เช่น `Plan Date`, `Actual Survey Date`, `Admin Name`) ถ้าเปลี่ยนชื่อหัวคอลัมน์ ให้แก้ที่ `FIELDS` ใน `functions/api/data.js`
> วันที่ในชีตต้องเป็นรูปแบบ วัน/เดือน/ปี ค.ศ. (เช่น 14/12/2026)

## ทดสอบในเครื่อง (ไม่บังคับ)
```
cp .dev.vars.example .dev.vars   # แล้วใส่ค่าจริง
npx wrangler pages dev public --kv USERS_KV
```

## หมายเหตุด้านความปลอดภัย
- รหัสผ่านเก็บเป็น hash (PBKDF2-SHA256) ใน Cloudflare KV ไม่มีรหัสผ่านจริงอยู่ในระบบ
- Session ใช้ cookie แบบ HttpOnly + Secure อายุ 7 วัน (เปลี่ยน/รีเซ็ตรหัสแล้ว session เดิมใช้ไม่ได้)
- Apps Script URL และ API_KEY อยู่ใน Cloudflare เท่านั้น หน้าเว็บมองไม่เห็น
- ภาพดาวเทียมจาก Esri World Imagery และแผนที่ถนนจาก OpenStreetMap (ใช้ฟรี มีเครดิตที่มุมแผนที่)
