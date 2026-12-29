# Deploy ขึ้น Cloud จาก Mac (ทีละขั้น)

ทุกคำสั่งในหน้านี้พิมพ์ใน **Terminal บน Mac** ที่โฟลเดอร์หลักของโปรเจกต์ ยกเว้นขั้น 1.5 ที่บอกไว้ชัดเจนว่าทำบนเซิร์ฟเวอร์
ใช้ Windows ให้อ่าน [คู่มือ Windows](cloud-deploy-windows.md) · เบื้องหลังและตารางแก้ปัญหาอยู่ที่ [cloud-deploy.md](../architecture/cloud-deploy.md)

> ขั้นตอนนี้ทดสอบกับ bash รุ่นเดียวกับ Mac ในเครื่องจำลองแล้ว แต่ยังไม่เคยทำบน Mac จริง ข้อความบนจออาจต่างจากตัวอย่างเล็กน้อย

> **ค่าตัวอย่างในหน้านี้ไม่ใช่ของจริง** ให้แทนด้วยค่าของคุณทุกครั้ง
>
> | ตัวอย่าง | คือ | ดูค่าจริงได้จาก |
> | --- | --- | --- |
> | `203.0.113.10` | IP ของเซิร์ฟเวอร์ | หลัง `@` ใน `BMS_DEPLOY_HOST` ของไฟล์ `.env.deploy` บนเครื่องที่ deploy ได้อยู่แล้ว |
> | `root` | ชื่อผู้ใช้บนเซิร์ฟเวอร์ | หน้า `@` ในค่าเดียวกัน |
> | `/var/www/ftp/bms` | โฟลเดอร์โปรเจกต์บนเซิร์ฟเวอร์ | `BMS_DEPLOY_DIR` ในไฟล์เดียวกัน |
> | `a1b2c3d4e`, `4f2af9087` | commit รุ่นใหม่ และรุ่นที่รันอยู่ | สคริปต์แสดงให้เอง |

ส่วนที่ 1 ทำครั้งเดียวต่อเครื่อง หลังจากนั้นเริ่มที่[ส่วนที่ 2](#ส่วนที่-2-deploy-ทุกครั้ง)

## ส่วนที่ 1: เตรียมเครื่องครั้งแรก

### 1.1 ตรวจเครื่อง

เมนู Apple → About This Mac แล้วดูบรรทัด Chip และ Memory

| Memory | ใช้ทำอะไรได้ |
| --- | --- |
| 16 GB ขึ้นไป | build และ deploy (ชิป M จะ build ช้ากว่าปกติ เพราะต้องสร้างให้ตรงกับชิปของเซิร์ฟเวอร์) |
| 8 GB | ตรวจและย้อนกลับเท่านั้น ให้ deploy จาก Windows |

เปิด FileVault ที่ System Settings → Privacy & Security เพราะเครื่องนี้จะเก็บค่าลับของ production

### 1.2 Docker Desktop

1. ติดตั้งจากเว็บ Docker เลือกให้ตรงชิป (Apple silicon หรือ Intel)
2. Settings → Resources → Memory ตั้งอย่างน้อย 8 GB แล้วกด Apply
3. เฉพาะชิป M: Settings → General เปิดตัวเลือกที่มีคำว่า Rosetta

ตรวจผล:

```bash
docker info --format '{{.MemTotal}}'
```

ตัวเลขต้องไม่ต่ำกว่า `7500000000` เช่น:

```console
8321515520
```

### 1.3 โปรเจกต์

ใช้ GitHub Desktop: File → Clone Repository → เลือก `Base2526/bms` ปกติจะอยู่ที่ `~/Documents/GitHub/bms` แล้วเปิด Terminal:

```bash
cd ~/Documents/GitHub/bms
```

```bash
git switch develop
```

ถ้า Mac ถามให้ติดตั้ง command line developer tools ให้กด Install รอจนเสร็จ แล้วพิมพ์ใหม่

### 1.4 สร้าง SSH key ของ Mac

อย่าคัดลอก key จาก Windows ถ้าเครื่องหายจะได้ถอนเฉพาะเครื่องนั้น

```bash
ssh-keygen -t ed25519
```

```console
Generating public/private ed25519 key pair.
Enter file in which to save the key (/Users/you/.ssh/id_ed25519):     ← กด Enter
Enter passphrase (empty for no passphrase):                           ← ตั้งรหัส (จอจะไม่แสดงตัวอักษร)
Enter same passphrase again:                                          ← พิมพ์รหัสเดิม
Your identification has been saved in /Users/you/.ssh/id_ed25519
Your public key has been saved in /Users/you/.ssh/id_ed25519.pub
```

ถ้าขึ้น `already exists. Overwrite (y/n)?` ให้ตอบ `n` แล้วใช้ key ที่มีอยู่ การเขียนทับทำให้ key เดิมใช้ไม่ได้ถาวร

เก็บรหัสไว้ใน Keychain เพราะสคริปต์ไม่หยุดถามรหัส:

```bash
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```

```console
Enter passphrase for /Users/you/.ssh/id_ed25519:     ← รหัสเดิม
Identity added: /Users/you/.ssh/id_ed25519 (you@MacBook-Air)
```

ให้ใช้ได้หลังเปิดเครื่องใหม่ด้วย:

```bash
touch ~/.ssh/config && open -e ~/.ssh/config
```

เพิ่มท้ายไฟล์ แล้วบันทึก:

```ini
Host 203.0.113.10
  AddKeysToAgent yes
  UseKeychain yes
  IdentityFile ~/.ssh/id_ed25519
```

### 1.5 อนุญาต key บนเซิร์ฟเวอร์

ขั้นนี้แก้ไฟล์ที่ใช้เข้าเซิร์ฟเวอร์ ถ้าทำพลาดอาจเข้าไม่ได้ จึง**ต้องเปิดหน้าต่างของเครื่องเดิมค้างไว้จนกว่า Mac จะเข้าได้**

**บน Mac:** แสดง public key

```bash
cat ~/.ssh/id_ed25519.pub
```

```console
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExample you@MacBook-Air
```

คัดลอกทั้งบรรทัด ไฟล์ `.pub` ส่งทางแชทได้ แต่**ห้ามส่ง `id_ed25519` ที่ไม่มี `.pub` ให้ใครเด็ดขาด**

**บนเครื่อง Windows ที่เข้าได้อยู่แล้ว:** เข้าเซิร์ฟเวอร์ สามคำสั่งหลังจากนี้รันบนเซิร์ฟเวอร์

```bash
ssh root@203.0.113.10
```

สำรองไฟล์เดิม:

```bash
cp -p ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak
```

เพิ่ม key โดยวางบรรทัดที่คัดลอกมาระหว่างเครื่องหมาย `'` สองตัวสุดท้าย (ต้องเป็น `>>` สองตัว ถ้าเป็น `>` ตัวเดียว key เดิมจะหายทั้งหมด):

```bash
printf '\n%s\n' 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExample you@MacBook-Air' >> ~/.ssh/authorized_keys
```

ตรวจว่ามีทั้ง key เดิมและ key ใหม่:

```bash
ssh-keygen -l -f ~/.ssh/authorized_keys
```

```console
256 SHA256:AbCd...  office-pc (ED25519)
256 SHA256:WxYz...  you@MacBook-Air (ED25519)
```

ถ้าผิด ให้คืนไฟล์เดิมจากหน้าต่างเดียวกัน: `cp -p ~/.ssh/authorized_keys.bak ~/.ssh/authorized_keys`

### 1.6 เข้าเซิร์ฟเวอร์จาก Mac ครั้งแรก

```bash
ssh root@203.0.113.10 hostname
```

```console
The authenticity of host '203.0.113.10 (203.0.113.10)' can't be established.
ED25519 key fingerprint is SHA256:Ex4mpleFingerprint...
Are you sure you want to continue connecting (yes/no/[fingerprint])?
```

**อย่าเพิ่งตอบ** ดูค่าที่ถูกต้องบนเครื่อง Windows ก่อน:

```bash
ssh-keygen -l -F 203.0.113.10
```

```console
# Host 203.0.113.10 found: line 13
203.0.113.10 ED25519 SHA256:Ex4mpleFingerprint...
```

- ค่าหลัง `SHA256:` ของแถว ED25519 ตรงกันทุกตัว: กลับมาที่ Mac พิมพ์ `yes` แล้วต้องเห็นชื่อเซิร์ฟเวอร์
- ไม่ตรง: ตอบ `no` และหยุด อาจไม่ใช่เซิร์ฟเวอร์ของเรา
- ขึ้น `Permission denied (publickey)`: key ในขั้น 1.5 ไม่ครบบรรทัดหรือยังไม่ได้เพิ่ม

เข้าได้แล้วจึงปิดหน้าต่างเซิร์ฟเวอร์บน Windows

### 1.7 ไฟล์ตั้งค่า

รอ 2 นาทีเพื่อไม่ให้ต่อ SSH ถี่เกินไป แล้วดึง `.env.prod` จากเซิร์ฟเวอร์โดยตรง ไม่ต้องส่งทางแชทหรืออีเมล:

```bash
scp root@203.0.113.10:/var/www/ftp/bms/.env.prod .env.prod
```

สร้าง `.env.deploy` แล้วแก้สองบรรทัด:

```bash
cp deploy/cloud/deploy.env.example .env.deploy
```

```bash
open -e .env.deploy
```

```ini
BMS_DEPLOY_HOST=root@203.0.113.10
BMS_DEPLOY_DIR=/var/www/ftp/bms
```

ห้ามมีช่องว่างรอบ `=` และห้ามใส่เครื่องหมายคำพูด จากนั้นให้เฉพาะคุณอ่านได้:

```bash
chmod 600 .env.prod .env.deploy
```

```bash
ls -l .env.prod .env.deploy
```

```console
-rw-------  1 you  staff   120 Jan  5 20:40 .env.deploy
-rw-------  1 you  staff  6120 Jan  5 20:38 .env.prod
```

### 1.8 ตรวจว่าเตรียมครบ

```bash
git status --short
```

ต้องไม่มีอะไรแสดง ถ้าเห็น `.env.prod` หรือ `.env.deploy` ให้หยุด อย่า commit ไฟล์เหล่านี้ จากนั้นทำขั้นที่ 2 ของส่วนถัดไป

## ส่วนที่ 2: deploy ทุกครั้ง

### เก็บ source checkout เดิมบน production (ทำครั้งเดียว)

ใช้ขั้นนี้ถ้า production ยังมี Git checkout ใต้ `/var/www/ftp/bms`. คำสั่งตรวจ web/ws และฐานก่อน แล้วถามยืนยันด้วย `yes`; จะสร้าง runtime Compose config และลบเฉพาะ source ที่ Git ติดตาม โดยไม่ build หรือ restart web/ws.

```bash
deploy/cloud/deploy.sh --cleanup-source
```

ไฟล์ `.env*`, Caddy config/certs, migrations, database dump, `storage/` และ `releases/` จะคงอยู่.

### ก่อนเริ่ม

- [ ] งานถูก merge เข้า `develop` และ Gate บน GitHub เขียวครบ
- [ ] เป็นช่วงที่ร้านไม่ได้ขาย เพราะเว็บและ POS จะหลุดช่วงสั้น ๆ
- [ ] ไม่มีคนอื่นกำลัง deploy จากอีกเครื่อง
- [ ] เปิด Docker Desktop และรอจนขึ้นว่าทำงานแล้ว
- [ ] เสียบสายชาร์จ และไม่ปิดฝาเครื่องระหว่างทำ

### ขั้นที่ 1: เข้าโฟลเดอร์และดึงโค้ด

เปิด Terminal แล้วเข้าโฟลเดอร์โปรเจกต์ (แก้ path ให้ตรงกับเครื่องของคุณ):

```bash
cd ~/Documents/GitHub/bms
```

```bash
git status
```

ต้องเห็นสองอย่างนี้ คืออยู่ที่ `develop` และไม่มีไฟล์ค้าง:

```console
On branch develop
Your branch is up to date with 'origin/develop'.

nothing to commit, working tree clean
```

```bash
git pull --ff-only
```

ผลที่ถูกต้องคือ `Already up to date.` หรือรายชื่อไฟล์ที่เปลี่ยน ถ้าขึ้น `Not possible to fast-forward` ให้หยุดและถามผู้ดูแลโค้ด อย่าใช้ `git reset`

### ขั้นที่ 2: ตรวจก่อน (ไม่เปลี่ยนอะไรบนเซิร์ฟเวอร์)

```bash
deploy/cloud/deploy.sh --check
```

**ตัวอย่างเมื่อพร้อม:**

```text
== 1/8 ตรวจโค้ดบนเครื่องนี้
commit a1b2c3d4e: Merge pull request #530 from Base2526/fix/example

== 2/8 ตรวจเซิร์ฟเวอร์และ migration (อ่านอย่างเดียว)
กำลังรัน web 4f2af9087 · ws 4f2af9087 · ผล deploy ล่าสุด OK-4f2af9087
ดิสก์ว่าง: ที่เก็บไฟล์สำรอง 12240 MB · Docker 15800 MB
ประวัติ deploy ล่าสุด:
    24/12/2026 20:15  สำเร็จ  4f2af9087  แทน 2d142e25d  จาก office-pc

== พร้อม deploy a1b2c3d4e
```

| ที่ต้องดู | ถูกต้องเมื่อ |
| --- | --- |
| `commit` | เป็นงานล่าสุดที่ต้องการขึ้น |
| `กำลังรัน web ... · ws ...` | สองตัวเป็นเลขเดียวกัน |
| บรรทัดสุดท้าย | ขึ้นว่า `พร้อม deploy` |

- ถ้าขึ้น `ไม่ต้อง deploy ซ้ำ` แปลว่ารุ่นนี้รันอยู่แล้ว ไม่ต้องทำอะไร
- ถ้ามีบรรทัดขึ้นต้นด้วย `✗` ให้แก้ก่อน ดู[ตารางแก้ปัญหา](../architecture/cloud-deploy.md#ตารางแก้ปัญหา)

**ตัวอย่างเมื่อ deploy ไปแล้วแต่สั่งซ้ำ** สคริปต์หยุดเอง ไม่ทับ:

```text
== ไม่ต้อง deploy ซ้ำ: production ใช้ a1b2c3d4e อยู่แล้ว ตั้งแต่ 05/01/2027 21:17
```

**ตัวอย่างเมื่อแก้แค่เอกสาร** ให้ข้ามรอบนี้ไป:

```text
⚠ โค้ดแอปเหมือนรุ่น 4f2af9087 ที่รันอยู่ จึงไม่จำเป็นต้อง deploy
  ถ้าทำต่อ เว็บจะหลุดช่วงสั้น ๆ และรุ่นย้อนกลับเดิมจะถูกแทนด้วยรุ่นที่รันอยู่ ทำต่อเฉพาะเมื่อแก้ NEXT_PUBLIC_* หรือ docker-compose

== ไม่จำเป็นต้อง deploy a1b2c3d4e
```

**ตัวอย่างเมื่อรุ่นนี้เคยมีปัญหา** ให้หาสาเหตุก่อน อย่าเพิ่ง deploy:

```text
⚠ รุ่นนี้เคยใช้แล้วต้องย้อนกลับ:
    05/01/2027 21:40  ย้อนกลับ  4f2af9087  แทน a1b2c3d4e  จาก office-pc

== deploy a1b2c3d4e ได้ แต่ให้อ่านคำเตือน ⚠ ก่อน
```

ถ้าสั่ง deploy จริงขณะมีคำเตือน `⚠` สคริปต์จะถามก่อน build ถ้าไม่แน่ใจให้พิมพ์ `no` เพื่อยกเลิก

### ขั้นที่ 3: deploy จริง

```bash
deploy/cloud/deploy.sh
```

สคริปต์ตรวจซ้ำ แล้วทำต่อเองจนถึงคำถาม `yes` ระหว่างนี้**เว็บยังเป็นรุ่นเดิม ลูกค้าใช้งานได้ปกติ**

**ช่วง build และส่งไฟล์:**

```text
== 3/8 build บนเครื่องนี้
[+] Building ...

== 4/8 ส่ง image ไปเซิร์ฟเวอร์
เว้นช่วงก่อนต่อ SSH ครั้งถัดไป 42 วินาที
  ส่งแล้ว 45 จาก 203 MB
  ส่งแล้ว 128 จาก 203 MB
```

- ถ้าเคย build รุ่นนี้ไว้แล้วแก้ `NEXT_PUBLIC_*` ใน `.env.prod` สคริปต์จะ build `web` ใหม่ให้เอง ต้องแก้ทั้งเครื่องนี้และเซิร์ฟเวอร์
- ข้อความ `เว้นช่วงก่อนต่อ SSH` เป็นเรื่องปกติ ให้รอ ไม่ต้องกดอะไร
- ถ้าขึ้น `การเชื่อมต่อหลุด จะส่งต่อจากที่ค้าง` สคริปต์ทำต่อเอง ไม่ต้องเริ่มใหม่
- เวลาขึ้นกับเครื่องและเน็ต ครั้งจริงเมื่อ 2026-12-24 จาก Windows ใช้ราว 8 นาทีตั้งแต่เริ่มส่งจนสลับเสร็จ ไม่รวมช่วง build

**ช่วงสำรองฐาน:**

```text
== 5/8 เตรียม runtime config

== 6/8 สำรองฐานและเตรียมรุ่นใหม่ (เว็บยังเป็นรุ่นเดิม)
ROLLBACK=rollback-20270105-211502
BACKUP=/root/bms-deploy/bms-before-a1b2c3d4e-20270105-211502.dump (48M)
RESULT=PREPARED-a1b2c3d4e
```

ต้องเห็น `BACKUP=` และ `RESULT=PREPARED-` จดชื่อไฟล์สำรองไว้

### ขั้นที่ 4: ยืนยันการสลับ

```text
พร้อมสลับ production เป็น a1b2c3d4e เว็บและ POS จะหลุดช่วงสั้น ๆ ควรทำนอกช่วงขาย
พิมพ์ yes เพื่อทำต่อ หรือ no เพื่อหยุด:
```

- พร้อมแล้ว: พิมพ์ `yes` ตัวเล็กทั้งหมด แล้วกด Enter
- ยังไม่พร้อม: พิมพ์ `no` เว็บจะยังเป็นรุ่นเดิม เรียกคำสั่งเดิมอีกครั้งภายหลังได้โดยไม่ต้องส่งไฟล์ใหม่
- ถ้าขึ้น `ไม่ใช่ yes หรือ no` แปลว่ามีตัวอักษรอื่นติดมา มักเกิดจากแป้นพิมพ์ภาษาไทย ให้เปลี่ยนเป็นภาษาอังกฤษแล้วพิมพ์ใหม่ ถามได้ 5 ครั้งแล้วจะหยุดเอง

**ตัวอย่างเมื่อสำเร็จ:**

```text
== 7/8 สลับรุ่นและตรวจผล (ถ้ารุ่นใหม่ไม่ตอบ จะย้อนกลับเอง)
 Container bms-web-1 Recreate
 Container bms-ws-1 Recreate
 Container bms-ws-1 Started
 Container bms-web-1 Started
RESULT=OK-a1b2c3d4e
บันทึก: 05/01/2027 21:17  สำเร็จ  a1b2c3d4e  แทน 4f2af9087  จาก MacBook-Air  โดย Somkid  |  สลับใน 24 วินาที · สำรอง bms-before-a1b2c3d4e-20270105-211502.dump · ...
ลบ image เก่า myapp-web:2d142e25d
ลบ image เก่า myapp-ws:2d142e25d
ลบ image เก่าบนเครื่องนี้ myapp-web:4f2af9087

== 8/8 เก็บ source checkout ที่ไม่จำเป็นบนเซิร์ฟเวอร์
SOURCE_TRACKED_FILES_REMOVED=NNN
GIT_CHECKOUT_REMOVED=yes

== เสร็จแล้ว: production ใช้ a1b2c3d4e
ลอง login และขายหนึ่งบิล ถ้ามีปัญหาย้อนกลับด้วย --rollback
```

ดูบรรทัด `เสร็จแล้ว: production ใช้` เป็นหลัก ถ้าไม่เห็นบรรทัดนี้ถือว่ายังไม่สำเร็จ
บรรทัด `บันทึก:` ถูกเก็บถาวรบนเซิร์ฟเวอร์ ดูย้อนหลังทั้งหมดได้ใน[ส่วนที่ 5](#ส่วนที่-5-ดูประวัติ-deploy)

### ขั้นที่ 5: ทดสอบหลัง deploy

สคริปต์ตรวจแค่ว่าหน้า login เปิดได้ ต้องลองเองทุกครั้ง:

- [ ] เปิดหน้าเว็บและ login เข้าหลังร้าน
- [ ] ดูเลขรุ่นท้ายเมนูซ้าย (เห็นเฉพาะผู้ดูแลแพลตฟอร์ม) ต้องตรงกับ commit ที่เพิ่ง deploy กดที่เลขเพื่อดูว่าเว็บกับ Realtime ตรงกัน
- [ ] เปิด POS และขายหนึ่งบิล ถ้ามีร้านทดสอบให้ใช้ร้านทดสอบ
- [ ] ดูว่าสต็อกและรายงานของบิลนั้นถูกต้อง
- [ ] ลองฟีเจอร์ที่แก้ในรอบนี้

## ส่ง image ตัวตั้งเวลา (เฉพาะเมื่อเจ้าของอนุมัติแล้ว)

deploy รุ่นล่าสุดให้เสร็จก่อน แล้วรันคำสั่งนี้ มัน build และส่ง image เท่านั้น **ไม่เปิดให้ทำงาน** และไม่แตะเว็บ
ขั้นเปิดใช้อยู่ใน [scheduler.md](../architecture/scheduler.md#เปิดครั้งแรกบน-production)

```bash
deploy/cloud/deploy.sh --scheduler
```

## ส่วนที่ 3: ย้อนกลับเมื่อมีปัญหา

ใช้เมื่อรุ่นใหม่มีปัญหาหลังสลับแล้ว ย้อนได้หนึ่งรุ่น และเว็บจะหลุดช่วงสั้น ๆ อีกครั้ง

```bash
deploy/cloud/deploy.sh --rollback
```

```text
ย้อน web และ ws กลับไปรุ่นก่อนหน้า (เว็บหลุดช่วงสั้น ๆ ฐานข้อมูลไม่ถูกย้อน)
พิมพ์ yes เพื่อทำต่อ หรือ no เพื่อหยุด: yes
เหตุผลสั้น ๆ สำหรับประวัติ (กด Enter เพื่อข้าม): printer error
RESULT=OK-rollback-20270105-211502
บันทึก: 05/01/2027 21:40  ย้อนกลับ  4f2af9087  แทน a1b2c3d4e  จาก MacBook-Air  โดย Somkid  |  สลับใน 22 วินาที · เหตุผล: printer error · ...

== ย้อนกลับแล้ว ลอง login และ POS
```

**ฐานข้อมูลไม่ถูกย้อน** บิลที่ขายไปแล้วยังอยู่ครบ แต่ถ้ารอบนี้รัน migration ไปด้วย ให้อ่านส่วน ROLLBACK ในไฟล์ migration ก่อนย้อน

## ส่วนที่ 4: เมื่อรอบนี้มี migration

ขั้นที่ 2 จะหยุดและบอกชื่อไฟล์:

```text
✗ ฐานข้อมูลขาด migration:
    db/migrations/10.186__bms_example.sql
migration ที่ใหม่กว่ารุ่นที่รันอยู่:
    db/migrations/10.186__bms_example.sql
✗ อ่านหัวไฟล์เหล่านี้และรันบนฐานก่อน แล้วเรียกใหม่พร้อม --migrations-done

หยุด: ยัง deploy ไม่ได้ แก้รายการ ✗ ก่อน
```

1. จาก Mac ส่งไฟล์ migration ไปยังเซิร์ฟเวอร์ก่อน (ไม่เปลี่ยนฐานหรือเว็บ):

   ```bash
   deploy/cloud/deploy.sh --stage-migrations
   ```

2. ทำตาม[ตัวอย่างรัน migration](../architecture/cloud-deploy.md#ตัวอย่างรัน-migration) บนเซิร์ฟเวอร์ แล้วกลับมาที่เครื่องนี้ deploy ด้วย:

   ```bash
   deploy/cloud/deploy.sh --migrations-done
   ```

ใช้ตัวเลือกนี้**เฉพาะเมื่อรันครบทุกไฟล์ที่แสดงแล้ว** สคริปต์ตรวจให้ไม่ได้ทุกไฟล์

## ส่วนที่ 5: ดูประวัติ deploy

ดูได้ทุกเมื่อ ไม่เปลี่ยนอะไรบนเซิร์ฟเวอร์:

```bash
deploy/cloud/deploy.sh --history
```

```text
== ประวัติ deploy ทั้งหมด
    05/01/2027 21:17  สำเร็จ  a1b2c3d4e  แทน 4f2af9087  จาก MacBook-Air  โดย Somkid
        สลับใน 24 วินาที · สำรอง bms-before-a1b2c3d4e-20270105-211502.dump · เริ่ม 05/01 21:02 · ไม่มี migration ใหม่ · key SHA256:g4W7...
    05/01/2027 21:40  ย้อนกลับ  4f2af9087  แทน a1b2c3d4e  จาก MacBook-Air  โดย Somkid
        สลับใน 22 วินาที · เหตุผล: printer error · key SHA256:g4W7...

สำเนาบนเครื่องนี้: /Users/somkid/bms-deploy/history.log
```

- ชื่อหลัง `โดย` มาจาก `git config --global user.name` ของเครื่องที่สั่ง ตั้งให้ครบทุกเครื่องก่อนใช้
- ถ้าต่อเซิร์ฟเวอร์ไม่ได้ คำสั่งนี้แสดงจากสำเนาบนเครื่อง ซึ่งอัปเดตทุกครั้งที่ตรวจ deploy หรือดูประวัติ
- ความหมายของแต่ละช่อง ดู[ประวัติ deploy](../architecture/cloud-deploy.md#ประวัติ-deploy)

## เมื่อเลิกใช้หรือเครื่องหาย

ถอนสิทธิ์ของ Mac ทันทีจากเครื่องอื่นที่เข้าเซิร์ฟเวอร์ได้ สำรองไฟล์ตามขั้น 1.5 แล้วเปิดแก้ ลบเฉพาะบรรทัดที่ลงท้ายด้วยชื่อ Mac เครื่องนั้น:

```bash
nano ~/.ssh/authorized_keys
```

ถ้าเครื่องหายจริง ให้เปลี่ยนค่าลับใน `.env.prod` ด้วย เพราะไฟล์นั้นอยู่ในเครื่อง
