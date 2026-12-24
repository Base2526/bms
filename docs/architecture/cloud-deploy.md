# Deploy ขึ้น Cloud (คำสั่งเดียว)

เซิร์ฟเวอร์ production มีแรม 1.9 GB แต่ build ของ `web` ต้องใช้มากกว่า 5 GB **ห้าม build บนเซิร์ฟเวอร์** (`up --build`):
2026-12-24 build ล้มด้วย exit 137 และการ build ซ้ำทำให้ image ของ `ws` ที่กำลังรันหายไปจนต้องกู้จาก container

สคริปต์ build บนเครื่องนักพัฒนา ส่ง image ขึ้นไป แล้วสลับเฉพาะ `web` กับ `ws`

**เลือกเครื่องที่ใช้ แล้วทำตามส่วนนั้นส่วนเดียว:** [Windows](#windows) · [Mac](#mac) ส่วนที่เหลือของหน้านี้ใช้ร่วมกันทั้งสองเครื่อง

| | Windows | Mac |
| --- | --- | --- |
| โปรแกรมที่ใช้พิมพ์คำสั่ง | PowerShell | Terminal |
| ไฟล์ที่รัน | `deploy/cloud/deploy.ps1` | `deploy/cloud/deploy.sh` |
| แรมของเครื่อง | 16 GB ขึ้นไป | 16 GB ขึ้นไป (8 GB ใช้ได้เฉพาะตรวจและย้อนกลับ) |

ทุกคำสั่งรันที่โฟลเดอร์หลักของโปรเจกต์ **บนเครื่องของคุณ ไม่ใช่บนเซิร์ฟเวอร์** แทน `<user>@<server>` ด้วยค่า `BMS_DEPLOY_HOST`

## Windows

### เตรียมครั้งแรก (Windows)

1. ติดตั้ง Git for Windows และ Docker Desktop ให้ Docker ใช้แรมได้อย่างน้อย 8 GB
2. มี SSH key ที่เข้าเซิร์ฟเวอร์ได้ และเคยต่อ SSH จากเครื่องนี้แล้วหนึ่งครั้ง
3. มี `.env.prod` ที่โฟลเดอร์หลักของโปรเจกต์
4. สร้าง `.env.deploy` แล้วเปิดแก้ที่อยู่เซิร์ฟเวอร์กับโฟลเดอร์:

   ```powershell
   Copy-Item deploy/cloud/deploy.env.example .env.deploy
   ```

   ```powershell
   notepad .env.deploy
   ```

### Deploy (Windows)

1. เปิด Docker Desktop แล้วดึงโค้ด:

   ```powershell
   git pull --ff-only
   ```

2. ตรวจอย่างเดียว ไม่เปลี่ยนอะไรบนเซิร์ฟเวอร์:

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1 -Check
   ```

3. deploy จริง พิมพ์ `yes` เมื่อถูกถาม:

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1
   ```

4. ลอง login และขายหนึ่งบิล ถ้ามีปัญหาให้ย้อนกลับ:

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1 -Rollback
   ```

ถ้าหยุดเพราะมี migration ใหม่ ให้[รัน migration](#สิ่งที่สคริปต์ไม่ทำ) ก่อน แล้ว deploy ด้วย:

```powershell
powershell -ExecutionPolicy Bypass -File deploy/cloud/deploy.ps1 -MigrationsDone
```

## Mac

### เตรียมครั้งแรก (Mac)

1. **เครื่อง:** เปิด FileVault เพราะเครื่องนี้จะเก็บค่าลับของ production
2. **Docker Desktop:** Settings → Resources ให้แรมอย่างน้อย 8 GB · ถ้าเป็นชิป M ให้เปิด Rosetta ใน Settings → General
   (สคริปต์สร้าง image ให้ตรงกับเซิร์ฟเวอร์เอง แต่จะช้ากว่าปกติ)
3. **โปรเจกต์:** clone จาก GitHub แล้วเข้าโฟลเดอร์และใช้ branch `develop`:

   ```bash
   git switch develop
   ```

4. **สร้าง SSH key ของ Mac เอง** อย่าคัดลอกจาก Windows ถ้าเครื่องหายจะได้ถอนเฉพาะเครื่องนั้น
   ตั้งรหัสให้ key และถ้าถามว่าจะเขียนทับ (`Overwrite`) ให้ตอบ `n` แล้วใช้ key เดิมของ Mac:

   ```bash
   ssh-keygen -t ed25519
   ```

   ```bash
   ssh-add --apple-use-keychain ~/.ssh/id_ed25519
   ```

   เพิ่มสามบรรทัดนี้ใน `~/.ssh/config` เพื่อให้ใช้ได้หลังเปิดเครื่องใหม่:

   ```text
   Host *
     AddKeysToAgent yes
     UseKeychain yes
   ```

5. **อนุญาต key นี้บนเซิร์ฟเวอร์** แสดง public key บน Mac แล้วคัดลอกทั้งบรรทัด (ไฟล์ที่ลงท้าย `.pub` เท่านั้น):

   ```bash
   cat ~/.ssh/id_ed25519.pub
   ```

   เข้าเซิร์ฟเวอร์จากเครื่องที่เข้าได้อยู่แล้ว สำรองไฟล์เดิม แล้วเพิ่มบรรทัดใหม่:

   ```bash
   cp -p ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak
   ```

   ```bash
   printf '\n%s\n' '<วาง public key ที่นี่>' >> ~/.ssh/authorized_keys
   ```

6. **ต่อครั้งแรกจาก Mac** เทียบ fingerprint ที่แสดงกับเครื่อง Windows (`ssh-keygen -l -F <server>`) ตรงกันจึงตอบ `yes`:

   ```bash
   ssh <user>@<server> hostname
   ```

7. **ไฟล์ตั้งค่า:** รอ 2 นาทีแล้วดึง `.env.prod` จากเซิร์ฟเวอร์ผ่าน SSH อย่าส่งทางแชทหรืออีเมล:

   ```bash
   scp <user>@<server>:<โฟลเดอร์โปรเจกต์บนเซิร์ฟเวอร์>/.env.prod .env.prod
   ```

   ```bash
   cp deploy/cloud/deploy.env.example .env.deploy
   ```

   ```bash
   chmod 600 .env.prod .env.deploy
   ```

   ```bash
   open -e .env.deploy
   ```

   ใส่ที่อยู่เซิร์ฟเวอร์กับโฟลเดอร์ให้เหมือนเครื่อง Windows

### Deploy (Mac)

1. เปิด Docker Desktop แล้วดึงโค้ด:

   ```bash
   git pull --ff-only
   ```

2. ตรวจอย่างเดียว ไม่เปลี่ยนอะไรบนเซิร์ฟเวอร์:

   ```bash
   deploy/cloud/deploy.sh --check
   ```

3. deploy จริง พิมพ์ `yes` เมื่อถูกถาม:

   ```bash
   deploy/cloud/deploy.sh
   ```

4. ลอง login และขายหนึ่งบิล ถ้ามีปัญหาให้ย้อนกลับ:

   ```bash
   deploy/cloud/deploy.sh --rollback
   ```

ถ้าหยุดเพราะมี migration ใหม่ ให้[รัน migration](#สิ่งที่สคริปต์ไม่ทำ) ก่อน แล้ว deploy ด้วย:

```bash
deploy/cloud/deploy.sh --migrations-done
```

## เมื่อใช้มากกว่าหนึ่งเครื่อง

- ทุกเครื่อง deploy ได้เฉพาะ commit ล่าสุดของ `origin/develop` และเซิร์ฟเวอร์รับงานทีละหนึ่ง แต่ควรตกลงกันว่าใครเป็นคน deploy
- ย้อนกลับจากเครื่องใดก็ได้ เพราะรุ่นย้อนกลับอยู่บนเซิร์ฟเวอร์
- แก้ `.env.prod` แล้วต้องแก้ทุกเครื่องและเซิร์ฟเวอร์ สคริปต์ตรวจให้เฉพาะ `NEXT_PUBLIC_*`

## ลำดับและจุดที่หยุด

1. **โค้ด:** ต้องอยู่ที่ `develop` ตรงกับ `origin/develop` และไม่มีไฟล์ค้าง
2. **เซิร์ฟเวอร์ (อ่านอย่างเดียว):** หยุดเมื่อฐานขาด migration ตาม `db/checks/schema-readiness.sql`, มีไฟล์ migration ใหม่กว่ารุ่นที่รัน
   แต่ยังไม่ยืนยัน, ค่า `NEXT_PUBLIC_*` สองเครื่องไม่ตรงกัน, ดิสก์ไม่พอ หรือมี build/deploy อื่นค้าง
3. **Build** `ws` แล้ว `web` ทีละตัว · 4. **ส่ง** พร้อม checksum ถ้าเน็ตหลุดจะส่งต่อจากที่ค้างเอง
   (อย่าเปิดตัวแสดงเปอร์เซ็นต์ของ `sftp`: บน Git for Windows ทำให้ไฟล์เพี้ยนและหลุดกลางทาง พบ 2026-12-24)
5. **เตรียม:** ติดแท็ก `rollback-<เวลา>` ให้ image ที่รันอยู่ สำรองฐาน และอ่านไฟล์สำรองจนจบ ถ้าไม่ผ่านจะหยุด เว็บยังเป็นรุ่นเดิม
6. **พิมพ์ `yes`** จึงสลับ เว็บและ POS หลุดช่วงสั้น ๆ ถ้ารุ่นใหม่ไม่ตอบใน 2 นาทีจะย้อนกลับเอง

ขั้น 5, 6 และการย้อนกลับทำงานต่อบนเซิร์ฟเวอร์แม้ SSH หลุด สคริปต์จะต่อกลับไปดูผลเองสูงสุด 10 ครั้ง และไม่เริ่มงานเดิมซ้ำ
ถ้ายังต่อไม่ได้ ดูผลภายหลังด้วยคำสั่งตรวจ (บรรทัด "ผล deploy ล่าสุด") log อยู่ใน `~/bms-deploy/`

## ถ้า SSH ขึ้น `Connection timed out`

ถ้าเว็บยังเปิดได้แต่พอร์ต 22 เงียบ มักเป็นเครือข่ายที่ทำงานหรือโปรแกรมความปลอดภัยในเครื่องที่บล็อกชั่วคราวเพราะต่อ SSH ถี่
(พบ 2026-12-24: SSH ไป github.com ก็ถูกบล็อกด้วย) สคริปต์จึงเว้นการต่อแต่ละครั้งอย่างน้อย 90 วินาที

1. หยุดทุกอย่างที่ต่อ SSH จากเครื่องนี้ แล้วรอ 15 นาที การลองซ้ำอาจทำให้ถูกบล็อกนานขึ้น
2. ลองคำสั่งตรวจครั้งเดียว ถ้าใช้ได้จึง deploy
3. ถ้ายังเป็นซ้ำ ให้ IT อนุญาต SSH จากเครื่องนี้ไปยังเซิร์ฟเวอร์ อย่าปิดโปรแกรมความปลอดภัยเอง
4. ถ้าต้องย้อนรุ่นด่วนขณะต่อ SSH ไม่ได้ ใช้ Console บนเว็บ DigitalOcean ในโฟลเดอร์โปรเจกต์:
   `bash deploy/cloud/remote.sh rollback "$PWD" none`

## เมื่อเซิร์ฟเวอร์ reboot

- `postgres`, `redis`, `ws`, `web` ตั้ง `restart: unless-stopped` ใน `docker-compose.prod.yml` ค่านี้มีผลเมื่อ container ถูกสร้างใหม่
  container ที่รันอยู่ก่อนหน้าให้ตั้งด้วย `docker update --restart unless-stopped <ชื่อ>` (ไม่ restart) · ตัวที่สั่งหยุดเองจะไม่กลับมา
- Caddy ที่รับเว็บอยู่ในโปรเจกต์ `whosscam2` ต้องตั้งแยก
- พอร์ตฐานข้อมูลถูกปิดจากอินเทอร์เน็ตด้วย `bms-block-db-ports.service` ซึ่งทำงานก่อน Docker (ufw กันพอร์ตที่ Docker เปิดไม่ได้)

## การเก็บกวาดหลัง deploy สำเร็จ

| ที่ไหน | ลบ | เก็บ |
| --- | --- | --- |
| เครื่องที่ deploy (Windows หรือ Mac) | `.test-output/deploy/bms-*.tar.gz` (เมื่อเซิร์ฟเวอร์โหลด image แล้ว) และ image `myapp-*` รุ่นเก่า | รุ่นล่าสุดและ build cache |
| เซิร์ฟเวอร์ | image ที่ชื่อเป็นเลข commit 9 ตัวหรือ `rollback-<วันที่>-<เวลา>` และไฟล์ที่ส่งค้างเกิน 2 ชั่วโมง | รุ่นที่รันอยู่ รุ่นย้อนกลับล่าสุด image ที่ตั้งชื่อเอง และไฟล์สำรองฐานทุกไฟล์ |

ย้อนกลับได้หนึ่งรุ่น ถ้าต้องการรุ่นที่เก่ากว่านั้นต้อง build ใหม่จาก git · ถ้าสลับไม่สำเร็จจะไม่ลบ image · ห้ามใช้ `docker system prune`

## ดูฐานข้อมูล production

ไม่มี pgAdmin บนเซิร์ฟเวอร์ (อยู่ใน `docker-compose.dev.yml` เท่านั้น) ใช้ DBeaver หรือ pgAdmin บนเครื่องของคุณต่อผ่าน SSH (คำสั่งเดียวกันทั้ง Windows และ Mac):

```text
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
- ไม่ลบไฟล์สำรอง ให้ลบเองเมื่อแน่ใจ ไฟล์สำรองมีข้อมูลลูกค้าและอยู่เครื่องเดียวกับฐาน จึงต้องคัดลอกออกไปเก็บที่ปลอดภัยด้วย
- ไม่ทดสอบ login หรือการขาย ต้องลองเองทุกครั้งหลัง deploy
- เปลี่ยนแค่ `.env.prod` บนเซิร์ฟเวอร์ ไม่ต้องใช้สคริปต์ (ยกเว้น `NEXT_PUBLIC_*` ซึ่งฝังตอน build):
  `docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build --no-deps web ws`

## หลักฐาน

2026-12-24 ซ้อมกับเซิร์ฟเวอร์ Ubuntu 24.04 จำลอง (SSH, Docker, Postgres จริง แต่ `web`/`ws` เป็นตัวแทนขนาดเล็ก): deploy, ตอบปฏิเสธ,
migration ขาด, สำรองไม่ผ่าน, รุ่นใหม่พัง, SSH หลุดระหว่างสลับ, ย้อนกลับ · จำลองลิงก์ที่ถูกตัดทุก 5 วินาทีระหว่างสำรอง สลับ และย้อนกลับ
(SSH และ git จริง แต่ Docker/Postgres เป็นตัวแทน) ทุกขั้นจบและทำครั้งเดียว · deploy จริงด้วยสคริปต์นี้ครั้งแรก 2026-12-24 (`4f2af9087`) สำเร็จ · การเก็บกวาดซ้อมกับ Docker 29.1.3 แล้ว (ย้อนกลับหลังลบ, รุ่นใหม่เสีย, สลับค้างครึ่งทาง) แต่ยังไม่เคยทำงานบน production · ยังไม่เคยรันบน Mac จริง (ทดสอบด้วย bash 3.2 เท่านั้น)
