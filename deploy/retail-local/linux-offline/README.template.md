# BMS POS+ Retail Local {{VERSION}} — Linux x64

แพ็กเกจชุดนี้เป็น **internal pilot build แบบ unsigned** สำหรับ Ubuntu x86_64 ร้านเดียว ใช้ฐานข้อมูล
PostgreSQL ในเครื่องเดียว ไม่มี cloud replica, ไม่มี offline tender แยก และไม่มี auto-update

## เลือกไฟล์ติดตั้ง

| ไฟล์ | ใช้กับเครื่อง | สิ่งที่ติดตั้ง |
| --- | --- | --- |
| `BMS-POS-Plus-Retail-Local-Server-POS-{{VERSION}}-linux-x64.deb` | เครื่องหลักที่เป็นทั้ง Server และจอขาย | Server payload แบบ offline และตัวติดตั้ง BMS POS+ |
| `BMS-POS-Plus-Retail-Local-Server-{{VERSION}}-linux-x64.deb` | เครื่อง Server อย่างเดียว | Web, WS, PostgreSQL และ Redis ผ่าน Docker |
| `BMS-POS-Plus-Retail-Local-POS-{{VERSION}}-linux-x64.deb` | เครื่องแคชเชียร์ Ubuntu Desktop | BMS POS+ แบบติดตั้งในระบบ |
| `BMS-POS-Plus-Retail-Local-POS-{{VERSION}}-linux-x64.AppImage` | เครื่องแคชเชียร์ที่ไม่ต้องการติดตั้ง package | BMS POS+ แบบ portable |

Linux x86/32-bit ไม่มีในรุ่นนี้ เพราะ Electron ที่ใช้อยู่รองรับ Linux x64 เท่านั้น เครื่อง Linux
32-bit ต้องเปลี่ยน OS/เครื่อง หรือใช้ browser POS จากอุปกรณ์ที่รองรับแทน

## Hardware และ Software ที่ต้องมี

### Server หรือ Server + POS

- CPU x86_64 อย่างน้อย 2 cores; แนะนำ 4 cores เมื่อใช้ Server + POS
- RAM ขั้นต่ำ 4 GB; แนะนำ 8 GB (ห้ามใช้เครื่อง 1–2 GB สำหรับ production)
- พื้นที่ว่างขั้นต่ำ 15 GB; แนะนำ SSD 40 GB ขึ้นไป และต้องมีสื่อ backup แยกอีกชุด
- Ubuntu 22.04 LTS หรือ 24.04 LTS แบบ 64-bit
- Docker Engine และ Docker Compose v2 ต้องพร้อมก่อนรัน setup
- ต้องมี `bash`, `curl`, `jq`, `openssl`, `tar`, `ca-certificates`
- พอร์ต loopback `3100` และ `3101` ต้องว่าง; PostgreSQL/Redis ไม่เปิด host port
- สำหรับ Server + POS ต้องเป็น Ubuntu Desktop ที่มี graphical session
- เครื่องพิมพ์ใบเสร็จ, barcode scanner และ cash drawer เป็นอุปกรณ์เสริม ต้องทดสอบ driver
  กับรุ่นจริงก่อนเปิดร้าน
- UPS แนะนำอย่างยิ่งสำหรับเครื่อง Server และอุปกรณ์ network

Docker images ของแอปอยู่ใน Server `.deb` แล้ว จึงไม่ต้องดาวน์โหลด image ระหว่าง setup แต่การติดตั้ง
dependency ของ Ubuntu/Docker ครั้งแรกอาจต้องใช้ repository หรือสื่อ package ภายในร้าน

### POS x64

- CPU x86_64 2 cores ขึ้นไป
- RAM ขั้นต่ำ 4 GB; แนะนำ 8 GB
- พื้นที่ว่างอย่างน้อย 1 GB
- Ubuntu Desktop 22.04/24.04 x64 พร้อม GTK 3 และ system keyring ที่ใช้งานได้
- POS ปฏิเสธการ pairing เมื่อ Electron ใช้ `basic_text` เพราะ token จะไม่ถูกเข้ารหัส
- ต้องเข้าถึง Server ที่จับคู่ไว้ได้; ค่าเริ่มต้นของ Server bind เฉพาะ `127.0.0.1` ถ้าอยู่คนละเครื่อง
  ดู "เปิดให้อุปกรณ์ใน Wi-Fi/LAN ของร้านเชื่อมต่อ (pilot)" ด้านล่าง ห้ามเปลี่ยน
  `BMS_LOCAL_BIND_ADDRESS` เป็น IP ของ LAN เพราะพอร์ต `3100`/`3101` เป็น HTTP ธรรมดาที่ส่ง token ของเครื่อง POS

## ติดตั้ง

ตรวจ checksum ก่อนทุกครั้ง:

```bash
sha256sum -c BMS-POS-Plus-Retail-Local-Server-{{VERSION}}-linux-x64.deb.sha256
```

ติดตั้ง Server อย่างเดียว:

```bash
sudo apt install ./BMS-POS-Plus-Retail-Local-Server-{{VERSION}}-linux-x64.deb
sudo bms-retail-local-setup
```

ติดตั้ง Server + POS:

```bash
sudo apt install ./BMS-POS-Plus-Retail-Local-Server-POS-{{VERSION}}-linux-x64.deb
sudo bms-retail-local-setup
```

ติดตั้ง POS แยก:

```bash
sudo apt install ./BMS-POS-Plus-Retail-Local-POS-{{VERSION}}-linux-x64.deb
```

ใช้ AppImage:

```bash
chmod +x BMS-POS-Plus-Retail-Local-POS-{{VERSION}}-linux-x64.AppImage
./BMS-POS-Plus-Retail-Local-POS-{{VERSION}}-linux-x64.AppImage
```

ระหว่าง `bms-retail-local-setup` ระบบจะสร้าง secrets แบบสุ่ม, โหลด image ที่ตรวจ checksumแล้ว,
ถามข้อมูลร้าน ประเภทร้าน ว่าจะสร้าง Starter Catalog หรือไม่ รวมถึง Admin/PIN, provision ร้าน และตรวจ
health ของ Web/WS จากนั้นจะแสดง POS pairing token ครั้งเดียว Starter Catalog มีสินค้า Draft 4 รายการ
ตามประเภทร้าน สต็อก 0 และไม่แสดงออนไลน์; ตรวจหรือลบทั้งชุดได้ที่ Admin > เริ่มต้นใช้งาน

## คำสั่งดูแลระบบ

```bash
sudo bms-retail-local-start
sudo bms-retail-local-stop
sudo bms-retail-local-status
sudo bms-retail-local-doctor
sudo bms-retail-local-backup /mnt/encrypted-backup
sudo bms-retail-local-lan status
```

เปิด Admin ที่ `http://127.0.0.1:3100/admin/login`

Backup ต้องเก็บทั้ง database, uploaded files และ secrets ระบบจะรวมสิ่งเหล่านี้ไว้ให้ แต่ปลายทางต้องเป็น
สื่อเข้ารหัส/NAS ที่แยกจาก disk ของ Server ทดสอบ restore บนเครื่องทดสอบก่อนใช้จริงเสมอ การถอน package
จะไม่ลบข้อมูลใน `/var/lib/bms-retail-local`

## เปิดให้อุปกรณ์ใน Wi-Fi/LAN ของร้านเชื่อมต่อ (pilot)

ค่าเริ่มต้นปิดอยู่ เปิดแล้วจะมี HTTPS gateway ฟังเฉพาะ IP ของ Server ใน LAN ร้าน ใบรับรองออกโดย CA
ของร้านนี้เอง (ไม่ใช้อินเทอร์เน็ต) และ firewall รับเฉพาะเครือข่ายที่กำหนด Web/WS/PostgreSQL/Redis
ยังไม่เปิดสู่ LAN

ก่อนเปิด:

1. จอง IP ให้ Server ใน router (DHCP reservation) เพราะใบรับรองผูกกับ IP นี้
2. ปิด AP/client isolation หรือ guest mode ของ Wi-Fi ที่เครื่อง POS ใช้
3. ตรวจว่ามี Docker chain `DOCKER-USER` (Docker Engine ปกติมีอยู่แล้ว)

```bash
ip -4 addr                     # ดู IP ของ Server เช่น 192.168.1.10/24
sudo bms-retail-local-lan enable --address 192.168.1.10 --subnet 192.168.1.0/24
sudo bms-retail-local-lan status
sudo bms-retail-local-doctor
```

**`enable` จะ restart web และ live update ของ Server นี้ การขายบนเครื่องนี้หยุดได้ถึงประมาณ 1 นาที
ให้ปิดบิลที่ค้างอยู่ก่อน** คำสั่งจะแสดง URL (`https://192.168.1.10`), fingerprint และ key pin ของ CA ร้าน ไฟล์ CA สาธารณะอยู่ที่
`/var/lib/bms-retail-local/lan/ca/ca.crt` ส่วน private key ของ CA ไม่ออกจาก Server และถูกรวมใน backup
(`lan.tar.gz`) ถ้าตรวจ HTTPS หรือ live update ไม่ผ่าน คำสั่งจะปิด LAN กลับให้เองและเครื่อง Server ยังใช้
`127.0.0.1` ได้ตามเดิม

- ใบรับรองอายุ 397 วัน; `doctor` เตือนก่อนหมด 30 วัน ต่ออายุด้วย `sudo bms-retail-local-lan renew-cert`
  (CA เดิม อุปกรณ์ไม่ต้องจับคู่ใหม่)
- ถ้า IP ของ Server เปลี่ยน การ start จะแจ้ง error และไม่เปิด LAN จนกว่าจะรัน `enable` ด้วย IP ใหม่
- ปิดด้วย `sudo bms-retail-local-lan disable` (เก็บ CA ไว้)
- **จับคู่เครื่องขาย:** หน้า "เครื่องขาย + PIN" กด "จับคู่ (QR ใช้ครั้งเดียว)" จะได้ QR และรหัส `pcd_...`
  ที่ใช้ได้ครั้งเดียวภายใน 10 นาที พร้อม fingerprint ของ CA ร้าน QR นี้ไม่มี token ของเครื่อง เมื่อจับคู่
  สำเร็จ เครื่องที่ใช้ token เดิมของเครื่องขายนั้นจะหลุดการเชื่อมต่อ
  - **BMS POS+ Desktop:** สแกน/วางลิงก์จาก QR (ตรวจ CA ร้านให้อัตโนมัติ) หรือพิมพ์รหัส + `https://<IP>`
    แล้ว**เทียบ fingerprint ที่แอปแสดงกับหน้า "เครื่องขาย + PIN" ให้ตรงทุกตัวก่อนกดยืนยัน**
  - **iPad/Android (แอป BMS POS+ รุ่นที่มีการตรวจ CA ร้าน):** สแกน QR ใช้ครั้งเดียว แอปจะตรวจใบรับรองกับ
    CA ร้านเองโดยไม่ใช้ใบรับรองของระบบ และรับ CA ร้านเฉพาะ IP ในเครือข่ายร้าน (10.x, 172.16–31.x,
    192.168.x) แอปรุ่นเก่าที่ไม่มีการตรวจนี้จะปฏิเสธ QR และไม่ส่งรหัสออกไป
  - **เบราว์เซอร์:** ใช้ได้บนตัว Server เท่านั้น (`http://127.0.0.1:3100/pos` ใส่รหัส `pcd_...` ในช่องจับคู่)
    เบราว์เซอร์บนเครื่องอื่นไม่เชื่อใบรับรองของร้าน ให้ใช้แอป BMS POS+ แทน **ห้ามติดตั้ง `ca.crt` ลงใน
    เครื่องหรือเบราว์เซอร์** เพราะ CA ร้านไม่ได้จำกัดโดเมน เครื่องที่เชื่อ CA นี้จะเชื่อใบรับรองที่ CA นี้ออกให้ทุกเว็บ
- **สถานะ pilot:** ทดสอบบนเครือข่ายของเครื่องพัฒนาเครื่องเดียว (Android emulator, BMS POS+ Desktop และ
  client ทดสอบผ่าน gateway ที่ใช้ CA ร้าน) ยังไม่ได้ทดสอบกับ iPad/Android/เครื่อง POS จริงในร้าน และยังไม่ได้
  ทดสอบโดยถอดสายอินเทอร์เน็ตจริง ห้ามกดยอมรับคำเตือนใบรับรองบนอุปกรณ์ใด ๆ

### แก้ปัญหาการเชื่อมต่อในร้าน

| อาการ | สาเหตุที่พบบ่อย | วิธีแก้ |
| --- | --- | --- |
| เครื่องขายแจ้ง "ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้" ทุกเครื่อง | Server ปิดอยู่, IP ของ Server เปลี่ยน, หรือ Wi-Fi คนละวง | บน Server รัน `sudo bms-retail-local-doctor` ถ้า `lan-address-on-server` ไม่ผ่าน ให้จอง IP เดิมใน router หรือรัน `enable` ด้วย IP ใหม่แล้วจับคู่ทุกเครื่องใหม่ (CA เดิม) |
| บางเครื่องต่อได้ บางเครื่องต่อไม่ได้ | AP/client isolation หรือ guest Wi-Fi, เครื่องอยู่คนละ subnet | ย้ายเครื่องไป Wi-Fi ของพนักงาน ปิด client isolation ตรวจว่า IP ของเครื่องอยู่ใน `--subnet` ที่ตั้งไว้ |
| Desktop แจ้ง "ใบรับรองของเซิร์ฟเวอร์ร้านไม่ตรงกับที่เครื่องนี้จับคู่ไว้" | มีเครื่องอื่นตอบแทน Server ที่ IP นี้ หรือติดตั้ง Server ใหม่จน CA เปลี่ยน | **หยุดขายบนเครื่องนั้น** ตรวจ fingerprint ใน `sudo bms-retail-local-lan status` เทียบกับหน้า "เครื่องขาย + PIN" ถ้า CA เปลี่ยนเพราะติดตั้งใหม่จริง ให้ restore CA จาก backup (`lan.tar.gz`) หรือจับคู่ทุกเครื่องใหม่ |
| แอป iPad/Android แจ้งเชื่อมต่อไม่ได้หลังติดตั้ง Server ใหม่ | CA ร้านเปลี่ยน แอปจึงปฏิเสธตามที่ปักไว้ | เหมือนข้อบน: restore CA เดิมหรือจับคู่ใหม่ด้วย QR ใช้ครั้งเดียว |
| `doctor` แจ้ง `disk-runtime`/`disk-docker-data` WARN หรือ FAIL | พื้นที่ดิสก์เหลือต่ำกว่า 15 % / 5 % | ย้าย backup เก่าออกจาก Server, ขยายดิสก์ ถ้าดิสก์เต็ม PostgreSQL จะบันทึกการขายไม่ได้ (ระบบไม่ได้บล็อกการขายเอง แต่แจ้งเตือนที่ `doctor` และที่หน้าสถานะเครื่องขาย) |
| `doctor` แจ้ง `clock-synchronized` WARN | Server ไม่มีแหล่งเวลา (ร้านไม่มีอินเทอร์เน็ต) | ตรวจวันเวลาของ Server ก่อนเปิดกะ เพราะเลขบิล กะ และรายงาน VAT ใช้เวลาของ Server |
| ใบรับรองใกล้หมดอายุ (`lan-certificate-valid-30-days` ไม่ผ่าน) | ใบรับรองอายุ 397 วัน | `sudo bms-retail-local-lan renew-cert` (CA เดิม ไม่ต้องจับคู่ใหม่) |
| ต้องการกู้ข้อมูลจาก backup | — | ชุด Linux นี้ยังไม่มีคำสั่ง restore อัตโนมัติ ให้ติดต่อทีม support เพื่อทำ restore แบบมีผู้ดูแล และทดสอบบนเครื่องทดสอบก่อน |

## SHA-256

| ไฟล์ | SHA-256 |
| --- | --- |
| Server + POS x64 DEB | `{{SERVER_POS_SHA256}}` |
| Server x64 DEB | `{{SERVER_SHA256}}` |
| POS x64 DEB | `{{POS_DEB_SHA256}}` |
| POS x64 AppImage | `{{POS_APPIMAGE_SHA256}}` |

## ข้อจำกัดของ pilot build

- ทุกไฟล์ unsigned; Ubuntu อาจแสดงคำเตือน และไม่มี auto-update
- Build นี้สร้างใน Linux container บนเครื่อง Windows/WSL2 ยังไม่ใช่ผลรับรองจาก clean native Ubuntu
- ก่อนเปิดร้านต้องทดสอบ clean install, restart หลังไฟดับ, ขาย/คืน/ปิดกะ, peripheral, backup และ restore
- อย่าเปิดพอร์ตฐานข้อมูลหรือ Redis และอย่า copy `.env` ไปช่องทางที่ไม่เข้ารหัส
- การขายผ่าน Wi-Fi/LAN ของร้านยังไม่ได้รับการยืนยันบนอุปกรณ์จริงในร้านหรือแบบไม่มีอินเทอร์เน็ตจริง (ดูหัวข้อ LAN ด้านบน)
