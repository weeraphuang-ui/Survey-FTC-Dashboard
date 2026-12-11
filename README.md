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
| `functions/api/*.js` | API: login, logout, me, data |
| `lib/auth.js` | ตรวจรหัสผ่านและ session |
| `apps-script/Code.gs` | โค้ดสำหรับวางใน Google Apps Script |
| `tools/make-user.html` | เครื่องมือสร้างผู้ใช้/รหัสผ่าน (เปิดในเครื่อง ไม่ต้องอัปโหลด) |

---

## ขั้นที่ 1: ตั้งค่า Google Apps Script (ทำครั้งเดียว)
1. เปิดไฟล์ `tools/make-user.html` ในเบราว์เซอร์ → กด **สร้าง API_KEY ใหม่** → เก็บค่าไว้
2. เปิด Google Sheet → **ส่วนขยาย (Extensions) > Apps Script**
3. ลบโค้ดเดิม วางโค้ดจาก `apps-script/Code.gs` แล้วกดบันทึก
4. ไปที่ **การตั้งค่าโปรเจกต์ (⚙️) > Script Properties > Add** ตั้ง Property = `API_KEY`, Value = ค่าจากข้อ 1
5. กด **Deploy > New deployment** เลือกประเภท **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - กด Deploy แล้วอนุญาตสิทธิ์ → copy **Web app URL** (ลงท้ายด้วย `/exec`)
6. ทดสอบ: เปิด `URL/exec?key=API_KEY` ในเบราว์เซอร์ ต้องเห็นข้อมูล JSON ถ้าไม่ใส่ key ต้องเห็น `unauthorized`

> ถ้าแก้โค้ด Apps Script ภายหลัง ต้อง **Deploy > Manage deployments > Edit > New version** ทุกครั้ง

## ขั้นที่ 2: สร้างผู้ใช้
1. เปิด `tools/make-user.html`
2. ใส่ Username, ชื่อที่แสดง, สิทธิ์ และรหัสผ่าน แล้วกด **เพิ่มผู้ใช้ลงรายการ** ทำซ้ำจนครบทุกคน
   - บัญชีของคุณเลือก **admin** (เห็นข้อมูลการจ่ายเงิน)
   - ทีมงานเลือก **viewer** (ดูได้เฉพาะสถานะงาน)
3. กด **Copy ค่า USERS** เก็บไว้
4. กด **สร้าง SESSION_SECRET ใหม่** เก็บไว้

> จะเพิ่มหรือลบผู้ใช้ภายหลัง: วางค่า USERS เดิมลงในช่อง แล้วเพิ่มคนใหม่ (หรือลบรายการคนนั้นออกจาก JSON) จากนั้นอัปเดตตัวแปรใน Cloudflare แล้ว Redeploy ผู้ใช้ที่ถูกลบจะออกจากระบบทันที

## ขั้นที่ 3: วางไฟล์บน GitHub
1. สร้าง repository ใหม่ (แนะนำ **Private**)
2. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้ ยกเว้น `.dev.vars` (ถ้ามี)

## ขั้นที่ 4: Deploy ด้วย Cloudflare Pages
1. Cloudflare Dashboard → **Workers & Pages > Create > Pages > Connect to Git** → เลือก repo
2. Build settings:
   - Framework preset: **None**
   - Build command: *(เว้นว่าง)*
   - Build output directory: **public**
3. **Settings > Variables and Secrets** (ตั้งทั้ง Production) เพิ่มเป็นแบบ **Secret/Encrypt**:

| ชื่อ | ค่า |
|---|---|
| `USERS` | ค่าจากขั้นที่ 2 ข้อ 3 |
| `SESSION_SECRET` | ค่าจากขั้นที่ 2 ข้อ 4 |
| `APPS_SCRIPT_URL` | Web app URL จากขั้นที่ 1 |
| `APPS_SCRIPT_KEY` | API_KEY จากขั้นที่ 1 |
| `CACHE_SECONDS` | (ไม่บังคับ) ระยะเวลาเก็บแคชข้อมูล ค่าเริ่มต้น 60 วินาที |

4. กลับไปที่ **Deployments > Retry deployment** (ตัวแปรจะมีผลหลัง deploy ใหม่)
5. เปิดเว็บ `https://<ชื่อโปรเจกต์>.pages.dev` แล้ว Login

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
npx wrangler pages dev public
```

## หมายเหตุด้านความปลอดภัย
- รหัสผ่านเก็บเป็น hash (PBKDF2-SHA256) ไม่มีรหัสผ่านจริงอยู่ในระบบ
- Session ใช้ cookie แบบ HttpOnly + Secure อายุ 7 วัน
- Apps Script URL และ API_KEY อยู่ใน Cloudflare เท่านั้น หน้าเว็บมองไม่เห็น
- ภาพดาวเทียมจาก Esri World Imagery และแผนที่ถนนจาก OpenStreetMap (ใช้ฟรี มีเครดิตที่มุมแผนที่)
