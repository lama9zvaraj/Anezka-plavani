# Anežka – plavecké časy

Interaktivní přehled závodních časů plavkyně Anežky (ročník 2014, oddíl **Krokodýl Brno**). Stránka ukazuje, jak se Anežka v jednotlivých disciplínách zlepšuje, a slouží zároveň jako místo, kam se zapisují nové časy.
URL: https://lama9zvaraj.github.io/Anezka-plavani/
## Co vizualizace umí

- **Grafy vývoje času** pro každý styl (kraul, znak, prsa, motýl, polohový závod) a každou trať.
- **Filtry** podle stylu, trati, roku a osobních rekordů.
- **Tabulka startů** s datem, závodem, časem, umístěním a mezičasy.
- **Srovnání s ročníkem 2014**: u oficiálních závodů ukazuje odstup od nejrychlejší plavkyně stejného ročníku a pořadí mezi nimi.
- **Přidávání a úpravy časů** přímo na stránce, chráněné PIN kódem.
- **Fotky k jednotlivým časům** ze závodu a z vyhlášení. Vidí je jen ten, kdo zná PIN.
- **Export do CSV** a světlý i tmavý režim.

## Odkud jsou data

- Všechny starty jsou v **Google tabulce** (list „Starty“, jeden řádek = jeden start). Stránka z ní čte a zapisuje do ní přes malý skript v Google Apps Script.
- Skript **každou noc sám doplní nové výsledky** z oficiálního systému Českého svazu plaveckých sportů (vysledky.czechswimming.cz).
- Fotky jsou v **soukromé složce na Disku Google** „Anežka – fotky ze závodů“ a jejich seznam v listu „Fotky“. Do tohoto repozitáře se neukládají. Před nahráním se zmenší a odstraní se z nich údaje o místě pořízení.
- `data.json` je záložní kopie dat. Stránka ji použije jen pro čtení, když není nastavené spojení s tabulkou.

## Soubory

| Soubor | K čemu |
| --- | --- |
| `index.html` | celá stránka (GitHub Pages) |
| `fotky.js`, `fotky.css` | galerie, nahrávání a prohlížení fotek |
| `data.json` | záložní data jen pro čtení |
| `apps-script/Code.gs` | skript v Google tabulce: čtení, zápis a noční stahování výsledků |

## Nastavení v kostce

1. V Google tabulce otevři **Rozšíření → Apps Script**, vlož `Code.gs` a ve **Vlastnostech skriptu** nastav `PIN` (volitelně `PIN_CTENI` pro prohlížení).
2. **Nasadit → Nové nasazení → Webová aplikace**, Spustit jako: **Já**, přístup: **Kdokoli**. Adresu končící `/exec` vlož do `API_URL` na začátku `index.html`.
3. Jednou spusť funkci `zapnoutAutomatickeStahovani`, tím se zapne noční stahování výsledků.
4. Jednou spusť funkci `povolitFotky` a povol přístup k Disku, tím se zapnou fotky.
5. Pro úpravy skriptu používej **Spravovat nasazení → Nová verze**, adresa tak zůstane stejná.
