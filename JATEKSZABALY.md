# 🎄 Karácsonyi Nagy Kvíz – Műsorvezetői Útmutató & Játékszabály

**Alapfelállás:** `11 játékos × 3 ajándék = Garantált 33 ajándék!`  
Nincs vesztes, nincs üres kéz – mindenki mosolyogva és pontosan **3 ajándékkal** áll fel a fa mellől! 🎁

---

## 1. Gyors előkészület (1 perc)

1. Készíts elő **33 becsomagolt ajándékot** (lehet számozott zsákból húzás vagy szabad választás a kupacból).
2. Indítsd el a szervert:
   ```bash
   cd /Users/tsongi/.gemini/antigravity/scratch/karacsonyi-kahoot
   npm start
   ```
3. Nyisd meg a **TV-n / laptopon** a műsorvezetői felületet: `http://localhost:3456/`
4. Kattints egyszer az oldalra (ez oldja fel az ünnepi hanghatásokat és a zenét). A jobb felső sarokban bármikor némítható.

> **Tipp:** Internetkapcsolat **nem** kell! A teljes játék, a hangok és a QR-kód is helyben működik az otthoni Wi-Fi-n.

---

## 2. Csatlakozás – két kényelmes mód

### 📱 A) Telefonos csatlakozás Wi-Fi QR-kóddal (ajánlott!)
1. Minden játékos csatlakozzon ugyanarra a Wi-Fi hálózatra, amin a gép van.
2. Olvassák be a TV képernyőjén látható **QR-kódot** (vagy gépeljék be a megjelenő címet és a **PIN-kódot**).
3. Válasszanak becenevet és karácsonyi ikont (`🎄 🎅 🦌 ⛄ …`), majd bökjenek a **„🎄 Csatlakozás!”** gombra.
4. **Automatikus visszacsatlakozás:** ha lezár a telefon vagy frissül az oldal, a játékos gond nélkül visszalép ugyanazzal a névvel és pontszámmal.

### 📺 B) Kézi TV-mód (ha valakinél nincs telefon)
- A lobbiban a műsorvezető a **„Játékos hozzáadása”** mezővel vagy a **„11 játékos gyors kitöltése”** gombbal vehet fel résztvevőket.
- Kérdés közben megjelenik a **kézi válaszrögzítő panel**, így a TV előtt bekiabálva vagy kézfeltartással is simán játszható a kvíz!
- Ha egy kézi játékos később mégis előveszi a telefonját és **ugyanazzal a névvel** csatlakozik, automatikusan átveszi a saját helyét és addigi pontjait.

---

## 3. Hogyan garantáljuk a 11 × 3 = 33 ajándékot?

A játék **két külön szálon** fut egyszerre:
- **Pontverseny (dicsőségért):** gyors helyes válasz = `500–1000 pont` + sorozatbónusz (legfeljebb `+300 pont`). A végén megkoronázzuk a #1–#3 helyezettet!
- **Ajándékosztás (mindenkinek 3 db!):** minden lezárt kérdés végén **pontosan 1 ajándék** talál gazdára az alábbi okos szabály szerint:

| Felvonás | Kérdések | Ajándékosztási szabály |
| :--- | :---: | :--- |
| **1. Felvonás:** Magyar Karácsonyi Klasszikusok & Hagyományok | 1–11. | **Leggyorsabb helyes válasz** viszi a kör ajándékát ⚡ |
| **2. Felvonás:** Ünnepi Filmek, Zenék & Világszokások | 12–22. | **Okos felzárkózó mód:** azok közül, akiknek még nincs 3 ajándékuk és jól válaszoltak, a **legkevesebb ajándékkal** rendelkező (holtversenynél a leggyorsabb) nyer 🌟 |
| **3. Felvonás:** Karácsonyi Meglepetések & Finálé | 23–33. | Ugyanaz az okos felzárkózó mód, így szépen kiegyenlítődnek a darabszámok |
| **Ráadás Kérdések** | 34–40. | Extra tartalék, ha még tovább játszanátok! |

### Mi történik, ha…
- **Senki nem találta el a választ?** → **🎅 Mikulás Vigasz-Sorsolás!** A játék véletlenszerűen kisorsolja a kör ajándékát a legkevesebb ajándékkal rendelkező válaszadók között.
- **Már mindenki eltalálta, de valaki már elérte a 3 ajándékot?** → Ő továbbra is kap **pontot** a dobogóért, az ajándék viszont automatikusan ahhoz kerül, akinek még **kevesebb mint 3** van!
- **Valaki mégis tévesen nyomott / át akarja adni?** → Az eredményképernyőn a **„🔄 Ajándék átadása / Újrasorsolás”** gombbal a műsorvezető egyetlen kattintással korrigálhatja.
- **Mindenki „Sebesség” módra vágyik?** → A lobbiban átkapcsolható `Okos` / `Sebesség` mód között; a végső kiegyenlítő ceremónia így is gondoskodik a pontos **3/3**-ról!

---

## 4. Korai befejezés & Különdíj Ceremónia 🎉

Fárad már a csapat, vagy sürget a vacsora / bejglievés?  
A műsorvezető bármikor rányomhat a **„Korai lezárás & Ajándékosztás”** gombra!

1. Ha bárkinek még hiányzik ajándéka a 3-ból, automatikusan elindul a **Különdíj Ceremónia** (15 vicces, magyar karácsonyi különdíjjal — pl. *A Bejgli Főszakértője*, *A Leggyorsabb Szaloncukor-Tolvaj*, *A Fényfüzér-Suttogó*).
2. Minden **„Következő különdíj →”** gombnyomásnál a legkevesebb ajándékkal rendelkező játékos kapja meg a következő tréfás címet és +1 ajándékot.
3. Amint **mindenki eléri a 3/3 ajándékot**, megjelenik a **Végső Dobogó** konfettiesővel és a teljes **Ajándék-ellenőrző táblával**.

---

## 5. Exportok a hivatalos Kahoot.it-hez

Ha esetleg mégis a hivatalos `kahoot.it` felületén szeretnéd lejátszani a kérdéseket, a lobbiban letölthető mindkét kész importfájl (mind a **40** kérdéssel):
- `exports/kahoot_import.xlsx` — Excel OpenXML táblázat (közvetlenül importálható)
- `exports/kahoot_import.csv` — UTF-8 BOM CSV Excelhez / Google Táblázatokhoz

---

## 6. Műsorvezetői minitippek
- **Kérdésváltás:** hagyjátok, hogy a játékosok nevetgéljenek a `funFact` érdekességeken!
- **Jó hangulat:** a 3/3-at elért játékosok is ugyanúgy küzdenek a pontokért, sőt már nyugodtan szurkolhatnak a többieknek!
- **Források:** a kvíz 40 kérdése ünnepi magyar és nemzetközi klasszikusokat ötvöz, beépítve két válogatott magyar Kahoot-kvíz (*A magyar népmese napja* és *Magyar kutyafajták*) legjobbjait.

**Boldog karácsonyt és fergeteges kvízestét! 🎄✨**
