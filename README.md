# 🎄 Karácsonyi Nagy Kvíz

Magyar nyelvű, helyi Wi-Fi-n futó Kahoot-stílusú karácsonyi kvíz — kifejezetten **11 játékos × 3 ajándék = garantált 33 ajándék** családi / baráti estékre!  
Nincs előfizetés, nincs felhő, nincs külső csomag: egy **Apple Silicon MacBook Air** TV-re kötve mindent helyben kiszolgál.

---

## ⚡ Indítás 10 másodperc alatt (MacBook Air + TV)

Nem kell hozzá `git`, Homebrew, Xcode vagy fejlesztői tudás.

### 1. megoldás — Egysoros Terminal indítás (ajánlott!)
Nyisd meg a **Terminal** alkalmazást (`Cmd + Szóköz` → írd be: `Terminal` → `Enter`), majd másold be ezt az egyetlen sort:

```zsh
curl -fsSL https://raw.githubusercontent.com/tsongi/karacsonyi-kahoot/main/start.zsh | zsh
```

A script automatikusan:
1. letölti a kvízt az Asztalra (`~/Desktop/karacsonyi-kahoot`, meglévő `.runtime/` megőrzésével),
2. ha nincs megfelelő Node.js (`>= 18`) a gépen, letölti a hivatalos, hordozható Apple Silicon Node.js-t (`v22.14.0`) csak a projekt `.runtime/node` mappájába (`sudo` nélkül),
3. megakadályozza a kijelző és a Wi-Fi elalvását játék közben (`caffeinate`),
4. elindítja a szervert a helyi Wi-Fi-n, kiírja a telefonos linket + PIN-t, és megnyitja a műsorvezetői felületet a böngészőben.

### 2. megoldás — Letöltött mappából (Finder / ZIP)
1. Töltsd le a repo ZIP-jét és csomagold ki.
2. Kattints duplán az **`Inditas_TV.command`** fájlra *(első alkalommal ha a macOS rákérdez: jobb katt → Megnyitás / Open)*.
   - Vagy Terminalból a mappában:
     ```zsh
     zsh start.zsh
     ```

---

## 📺 TV, HDMI és macOS tippek

- **HDMI kép és hang:** kösd össze a MacBook Airt HDMI-vel a TV-vel. Ha a hang még a laptopból szól: *Rendszerbeállítások → Hang → Kimenet* → válaszd ki a **TV-t**.
- **Teljes képernyő:** kattints egyszer a böngészőbe (ez feloldja a karácsonyi zenét és hanghatásokat is), majd nyomj **`F`** billentyűt.
  - Hasznos billentyűk: `F` = teljes képernyő · `M` = némítás · `R` = válasz felfedése · `Szóköz / Enter` = következő lépés.
- **macOS Tűzfal (Firewall) felugró ablak:** ha a gép megkérdezi, engedélyezed-e a bejövő kapcsolatokat a `node` számára, kattints az **„Allow / Engedélyezés”** gombra — ettől tudnak csatlakozni a telefonok.
- **Azonos Wi-Fi:** a laptop és mind a 11 telefon legyen ugyanazon az otthoni Wi-Fi hálózaton (vendéghálózat nélkül).
- **Ne zárd be a Terminal ablakot** játék közben! A kvíz végén a **`Ctrl+C`** szépen leállítja a szervert.

---

## 🎁 Garantált 11 × 3 = 33 ajándék

Minden kérdés végén **pontosan 1 ajándék** talál gazdára, miközben a pontverseny külön ágon fut:

- **1. Felvonás (1–11. kérdés):** a leggyorsabb helyes válasz nyer ajándékot.
- **2–3. Felvonás (12–33. kérdés):** okos felzárkózó mód — a helyesen válaszolók közül az kapja, akinek még kevesebb ajándéka van (holtversenynél a leggyorsabb).
- **Mikulás Vigasz-Sorsolás:** ha senki nem találta el, kisorsolódik a legkevesebb ajándékkal rendelkezők között.
- **Korai befejezés / Különdíj Ceremónia:** bármikor lezárható — a 15 tréfás magyar karácsonyi különdíj garantálja, hogy mindenki pontosan **3/3 ajándékkal** álljon fel a fa mellől.

Részletes műsorvezetői leírás: [`JATEKSZABALY.md`](JATEKSZABALY.md)

---

## 📥 Hivatalos Kahoot.it exportok

Mind a **40 kérdés** készen letölthető a hivatalos Kahoot importformátumban is:
- Excel (`.xlsx`): [`exports/kahoot_import.xlsx`](exports/kahoot_import.xlsx)
- CSV (UTF-8 BOM): [`exports/kahoot_import.csv`](exports/kahoot_import.csv)

*(A fájlok a futó műsorvezetői lobbi felületéről is egy kattintással letölthetők.)*

---

**Boldog karácsonyt és jó játékot! 🎄✨**
