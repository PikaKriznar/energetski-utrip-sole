# Energetski utrip šole

> **Varnostna kopija.** Ta repozitorij hrani prejšnjo različico (generična šola z MILP, digitalni dvojček OŠ Matije Čopa, energijska ura). Nadaljnji razvoj poteka v [mmt_custom_school](https://github.com/PikaKriznar/mmt_custom_school) (https://pikakriznar.github.io/mmt_custom_school/).

Demo interaktivnega energetskega portala za zaslon v šolski avli: sončna elektrarna (PV), baterijski hranilnik (BESS) in časovno prilagajanje kuhinjskih naprav.

**Vsi podatki so simulirani za generično šolo.** Portal ne upravlja nobenih naprav.

## Prikazi

- **Stanje zdaj** – vrtljiv 3D model šole (three.js) z infografikami; izbira dela šole spremeni grafe.
- **Kako deluje?** – shema energijskih tokov z razlagami posameznih komponent.
- **Kaj lahko naredimo bolje?** – primerjava osnovnega in optimiziranega delovanja, kapacitet baterije, vremena ter priporočila za kuhinjo.
- **OŠ Matije Čopa** – digitalni dvojček konkretne šole: obrisi stavb iz OpenStreetMap, sevanje in temperatura iz Open-Meteo, **energijska ura** (je dan v zelenem ali v rdečem?), koledar zadnjih tednov in *Kaj lahko jutri narediš bolje?*.
- **+ Tvoja šola** – iskalnik po vseh šolah v Sloveniji (seznam iz OpenStreetMap, shranjen v brskalnik za 30 dni; razume okrajšave OŠ, POŠ, ŠC) ali po naslovu oz. kraju (pokaže šole v bližini). Portal poišče stavbe in naredi enakega dvojčka. Profil se shrani v brskalnik zaslona; povezava `?school=<id>&kiosk` ga odpre neposredno.

Za javni zaslon dodajte `?kiosk` na konec povezave: po dveh minutah brez dotika se portal vrne na ambientni prikaz.

## Podatki in model

`model/optimize.py` izračuna 15-minutne sintetične profile in za 3 vremenske scenarije × 4 kapacitete baterije reši model MILP (SciPy/HiGHS). Cilj je najnižji strošek omrežja ob upoštevanju ravnovesja moči, omejitev baterije in časovnih oken kuhinje. Rezultat je datoteka `data.js`, ki jo portal uvozi.

```bash
pip install numpy scipy
python3 model/optimize.py
```

Sintetične profile v razdelku *Input profiles* je treba nadomestiti s podatki PVGIS, ARSO in meritvami šole, ko bodo na voljo.

## Digitalni dvojček (twin.js)

Energijska ura je ideja »dneva preseganja« (Earth Overshoot Day), preslikana na en šolski dan: šola ima dnevni **proračun** elektrike (pričakovana poraba za ta dan v letu in za to vreme, zmanjšana za cilj, privzeto 5 %). Ko skupna poraba preseže proračun, je dan **v rdečem** in ura pokaže, ob kateri uri se je to zgodilo. Za rdeč dan portal izpiše vzroke in nasvete za jutri (tudi najboljše sončno okno iz vremenske napovedi).

| Podatek | Vir | Ko ga ni |
|---|---|---|
| Obrisi in etaže stavb | OpenStreetMap (Nominatim + Overpass) | shematski model |
| Sevanje, temperatura, napoved | Open-Meteo | približno jasno nebo |
| 15-minutna poraba | CSV iz [mojelektro.si](https://mojelektro.si) (uvoz v »Podatki šole«) | ocena iz površine (32 kWh/m² na leto) |
| Letna poraba, kWp elektrarne, št. učencev | vnos šole | ocena iz površine in strehe |

Predpostavke so zbrane v `ASSUME` na vrhu `twin.js`. Šolski koledar je približen (`HOLIDAYS`, `BREAKS`).

### Podatki o šolah brez javnih strežnikov

Javni strežniki Overpass so pogosto preobremenjeni, zato portal seznam šol in obrise stavb najprej naloži iz repozitorija (`data/schools-si.json`, `data/buildings/`). Datoteke pripravi `tools/build_schools.py`, ki ga GitHub Actions zažene vsak ponedeljek (ali ročno: *Actions → Podatki o šolah → Run workflow*). Šola, ki je v OSM dodana pozneje, se naloži prek Overpass, če je ta dosegljiv.
