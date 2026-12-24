# Deploy ขึ้น Cloud (คำสั่งเดียว)

เซิร์ฟเวอร์ production มีแรม 1.9 GB แต่ build ของ `web` ต้องใช้มากกว่า 5 GB **ห้าม build บนเซิร์ฟเวอร์** (`up --build`):
2026-12-24 build ล้มด้วย exit 137 และการ build ซ้ำทำให้ image ของ `ws` ที่กำลังรันหายไปจนต้องกู้จาก container

สคริปต์ build บนเครื่องนักพัฒนา ส่ง image ขึ้นไป แล้วสลับเฉพาะ `web` กับ `ws`

## เตรียมครั้งแรก

1. ต้องมี Docker Desktop (แรมอย่างน้อย 7.5 GB), Git for Windows, `.env.prod` และ SSH key ที่เข้าเซิร์ฟเวอร์ได้
2. คัดลอก `deploy/cloud/deploy.env.example` เป็น `.env.deploy` ที่ root แล้วใส่ที่อยู่เซิร์ฟเวอร์ (git ไม่เก็บไฟล์นี้)

## ใช้งาน (PowerShell บนเครื่อง PC ที่ root ของโปรเจกต์)

**อย่ารันบนเซิร์ฟเวอร์** ถ้ารันในโฟลเดอร์โปรเจกต์ของเซิร์ฟเวอร์ สคริปต์จะหยุดเอง

| คำสั่ง | ทำอะไร |
| --- | --- |
| `powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1 -Check` | ตรวจอย่างเดียว ไม่เปลี่ยนอะไร |
| `powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1` | deploy จริง ถามยืนยันก่อนสลับ |
| `... deploy.ps1 -MigrationsDone` | ยืนยันว่าอ่านและรัน migration ที่แสดงแล้ว |
| `... deploy.ps1 -Rollback` | กลับไปรุ่นก่อนการสลับครั้งล่าสุด |

Linux/macOS ใช้ `deploy/cloud/deploy.sh` กับ `--check`, `--migrations-done`, `--rollback`

## ลำดับและจุดที่หยุด

1. **โค้ด:** ต้องอยู่ที่ `develop` ตรงกับ `origin/develop` และไม่มีไฟล์ค้าง
2. **เซิร์ฟเวอร์ (อ่านอย่างเดียว):** หยุดเมื่อฐานขาด migration ตาม `db/checks/schema-readiness.sql`, มีไฟล์ migration ใหม่กว่ารุ่นที่รัน
   แต่ยังไม่ยืนยัน, ค่า `NEXT_PUBLIC_*` สองเครื่องไม่ตรงกัน, ดิสก์ไม่พอ หรือมี build/deploy อื่นค้าง
3. **Build** `ws` แล้ว `web` ทีละตัว · 4. **ส่ง** พร้อม checksum ถ้าเน็ตหลุดจะส่งต่อจากที่ค้างเอง
   (อย่าเปิดตัวแสดงเปอร์เซ็นต์ของ `sftp`: บน Git for Windows ทำให้ไฟล์เพี้ยนและหลุดกลางทาง พบ 2026-12-24)
5. **เตรียม:** ติดแท็ก `rollback-<เวลา>` ให้ image ที่รันอยู่ สำรองฐาน และอ่านไฟล์สำรองจนจบ ถ้าไม่ผ่านจะหยุด เว็บยังเป็นรุ่นเดิม
6. **พิมพ์ `yes`** จึงสลับ เว็บและ POS หลุดช่วงสั้น ๆ ถ้ารุ่นใหม่ไม่ตอบใน 2 นาทีจะย้อนกลับเอง

ขั้น 5, 6 และ `-Rollback` ทำงานต่อบนเซิร์ฟเวอร์แม้ SSH หลุด สคริปต์จะต่อกลับไปดูผลเองสูงสุด 10 ครั้ง และไม่เริ่มงานเดิมซ้ำ
ถ้ายังต่อไม่ได้ ดูผลภายหลังด้วย `-Check` (บรรทัด "ผล deploy ล่าสุด") log อยู่ใน `~/bms-deploy/`

## ถ้า SSH ขึ้น `Connection timed out`

ถ้าเว็บยังเปิดได้แต่พอร์ต 22 เงียบ มักเป็นเครือข่ายที่ทำงานหรือโปรแกรมความปลอดภัยใน PC ที่บล็อกชั่วคราวเพราะต่อ SSH ถี่
(พบ 2026-12-24: SSH ไป github.com ก็ถูกบล็อกด้วย) สคริปต์จึงเว้นการต่อแต่ละครั้งอย่างน้อย 90 วินาที

1. หยุดทุกอย่างที่ต่อ SSH จากเครื่องนี้ แล้วรอ 15 นาที การลองซ้ำอาจทำให้ถูกบล็อกนานขึ้น
2. ลอง `-Check` ครั้งเดียว ถ้าใช้ได้จึง deploy
3. ถ้ายังเป็นซ้ำ ให้ IT อนุญาต SSH จากเครื่องนี้ไปยังเซิร์ฟเวอร์ อย่าปิดโปรแกรมความปลอดภัยเอง
4. ถ้าต้องย้อนรุ่นด่วนขณะต่อ SSH ไม่ได้ ใช้ Console บนเว็บ DigitalOcean ในโฟลเดอร์โปรเจกต์:
   `bash deploy/cloud/remote.sh rollback "$PWD" none`

## เมื่อเซิร์ฟเวอร์ reboot

- `postgres`, `redis`, `ws`, `web` ตั้ง `restart: unless-stopped` ใน `docker-compose.prod.yml` ค่านี้มีผลเมื่อ container ถูกสร้างใหม่
  container ที่รันอยู่ก่อนหน้าให้ตั้งด้วย `docker update --restart unless-stopped <ชื่อ>` (ไม่ restart) · ตัวที่สั่งหยุดเองจะไม่กลับมา
- Caddy ที่รับเว็บอยู่ในโปรเจกต์ `whosscam2` ต้องตั้งแยก
- พอร์ตฐานข้อมูลถูกปิดจากอินเทอร์เน็ตด้วย `bms-block-db-ports.service` ซึ่งทำงานก่อน Docker (ufw กันพอร์ตที่ Docker เปิดไม่ได้)

## ดูฐานข้อมูล production

ไม่มี pgAdmin บนเซิร์ฟเวอร์ (อยู่ใน `docker-compose.dev.yml` เท่านั้น) ใช้ DBeaver หรือ pgAdmin บน PC ต่อผ่าน SSH:

```powershell
ssh -N -L 15433:127.0.0.1:5433 <user>@<server>
```

เปิดค้างไว้แล้วต่อที่ `127.0.0.1:15433` ควรใช้ user แบบอ่านอย่างเดียว

## สิ่งที่สคริปต์ไม่ทำ

- **ไม่รัน migration ให้** สำรองฐานก่อน แล้วรันทีละไฟล์ตามเลขในโฟลเดอร์โปรเจกต์บนเซิร์ฟเวอร์ (หลัง `git pull --ff-only`):

  ```bash
  docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml exec -T postgres \
    sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < db/migrations/<ไฟล์>
  ```

- **การย้อนกลับไม่ย้อนฐานข้อมูล** อ่านส่วน ROLLBACK ในไฟล์ migration ก่อน
- ไม่ลบไฟล์สำรองหรือ image `rollback-*` เก่า ให้ลบเองเมื่อแน่ใจ ไฟล์สำรองมีข้อมูลลูกค้าและอยู่เครื่องเดียวกับฐาน จึงต้องคัดลอกออกไปเก็บที่ปลอดภัยด้วย
- ไม่ทดสอบ login หรือการขาย ต้องลองเองทุกครั้งหลัง deploy
- เปลี่ยนแค่ `.env.prod` บนเซิร์ฟเวอร์ ไม่ต้องใช้สคริปต์ (ยกเว้น `NEXT_PUBLIC_*` ซึ่งฝังตอน build):
  `docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build --no-deps web ws`

## หลักฐาน

2026-12-24 ซ้อมกับเซิร์ฟเวอร์ Ubuntu 24.04 จำลอง (SSH, Docker, Postgres จริง แต่ `web`/`ws` เป็นตัวแทนขนาดเล็ก): deploy, ตอบปฏิเสธ,
migration ขาด, สำรองไม่ผ่าน, รุ่นใหม่พัง, SSH หลุดระหว่างสลับ, ย้อนกลับ · จำลองลิงก์ที่ถูกตัดทุก 5 วินาทีระหว่างสำรอง สลับ และย้อนกลับ
(SSH และ git จริง แต่ Docker/Postgres เป็นตัวแทน) ทุกขั้นจบและทำครั้งเดียว · กับ production รันเฉพาะขั้นอ่านอย่างเดียว ยังไม่เคย deploy จริงด้วยสคริปต์นี้
