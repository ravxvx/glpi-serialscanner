# Serial Scanner (GLPI plugin)

Skanowanie numerów seryjnych telefonem, prosto w GLPI. Bez aplikacji i bez tokenów API: strona działa na zwykłej sesji GLPI i uprawnieniach użytkownika.

## Jak to wygląda

Podgląd ekranów na telefonie (makiety interfejsu wtyczki, nie zrzuty z działającego GLPI):

| Skanowanie | Brak trafienia: zapis numeru | Zakładka na karcie sprzętu |
|---|---|---|
| ![Skanowanie](docs/screenshots/1-skanowanie.png) | ![Zapis numeru](docs/screenshots/2-zapis-numeru.png) | ![Zakładka Skaner S/N](docs/screenshots/3-zakladka-sprzetu.png) |

## Co robi

1. Otwierasz **Narzędzia > Skaner numerów seryjnych** w przeglądarce telefonu i włączasz aparat.
2. Domyślnie skaner czyta tylko **kody kreskowe** (tryb „Kod kreskowy (S/N)”), żeby kod QR obok nie przeszkadzał. Przełącznik „Wszystkie kody” włącza też QR i Data Matrix. Skaner przeszukuje cały obraz (także lekko przechylony), więc nie trzeba dokładnie celować; na Androidzie używa też wbudowanego czytnika kodów telefonu. Są przyciski przybliżenia i latarki (jeśli telefon je obsługuje), a dotknięcie obrazu wyostrza. Skanujesz kod kreskowy lub QR (Code 128, Code 39, EAN, UPC, ITF, Data Matrix, QR, PDF417). Numer można też wpisać ręcznie.
3. Wtyczka szuka sprzętu po **numerze seryjnym i numerze inwentarzowym** w: komputerach, monitorach, telefonach, drukarkach, urządzeniach sieciowych i peryferiach, tylko w Twoich jednostkach.
   - Jedno trafienie: pokazuje sprzęt z dużymi, kolorowymi polami Tak/Nie (np. LADP) i przycisk „Otwórz kartę sprzętu”. Nie przekierowuje samo.
   - Przy każdym znalezionym sprzęcie widać pola Tak/Nie z wtyczki Fields (np. **LADP**, BYOD z bloku „IT Info”) jako zielony ✓ albo czerwony ✗.
   - Kilka trafień: pokazuje listę.
   - Brak trafień: proponuje **dodanie nowego sprzętu** z tym numerem (typ, nazwa, nr inwentarzowy, lokalizacja; trafia do bieżącej jednostki, a po dodaniu otwiera się jego karta). Niżej można też zapisać numer do istniejącego sprzętu (jako S/N albo nr inwentarzowy). Istniejący numer nadpisze tylko po zaznaczeniu „Nadpisz”. Zmiana trafia do historii sprzętu.

**Kody QR producentów (GS1):** gdy QR zawiera link w standardzie GS1 (np. `https://dpp.asus.com/01/<GTIN>/21/<numer>`) albo ciąg `(01)...(21)...`, wtyczka bierze z niego numer seryjny (pole 21), a nie cały link. Uwaga: ASUS w tym miejscu podaje zakodowany identyfikator, a nie numer z naklejki. Wtedy skanuj kod kreskowy obok napisu „S/N”. Prefiksy typu `S/N:` i `Serial No.` są obcinane.

**Najpierw sprzęt:** na karcie komputera, monitora itd. jest zakładka **Skaner S/N** z przyciskiem „Zeskanuj numer seryjny”. Otwiera skaner już ustawiony na ten sprzęt; po zeskanowaniu zapisujesz numer jednym kliknięciem. Zakładkę widzi tylko ktoś, kto może edytować dany sprzęt.

To samo ręcznym linkiem: `.../plugins/serialscanner/front/scan.php?itemtype=Computer&id=12` otwiera skaner od razu w trybie zapisu numeru do tego komputera.

## Wymagania

- GLPI 10.0, 11.0 lub 12.0, PHP 8.1+
- GLPI otwarte przez **HTTPS** (przeglądarka nie da dostępu do aparatu przez HTTP)

## Instalacja

1. Skopiuj folder `serialscanner` do katalogu `plugins/` GLPI (lub rozpakuj `serialscanner-1.7.0.zip`).
2. W GLPI: **Konfiguracja > Wtyczki**, przy „Serial Scanner” kliknij **Zainstaluj**, potem **Włącz**.
3. Wtyczka nie tworzy tabel w bazie, więc deinstalacja niczego nie zostawia.

## Uprawnienia

- Menu widzi każdy, kto może czytać co najmniej jeden z obsługiwanych typów sprzętu.
- Zapis numeru wymaga prawa edycji danego sprzętu.

## Pliki

- `src/Scanner.php` – wyszukiwanie i zapis
- `front/scan.php` – strona skanera
- `ajax/search.php` – wyszukiwanie (JSON)
- `public/scanner.js`, `public/scanner.css` – interfejs
- `public/lib/zxing-reader.js`, `public/lib/zxing_reader.wasm` – dekoder kodów (zxing-wasm 2.2.4, ZXing C++ w WebAssembly, MIT)
- `locales/pl_PL.*` – tłumaczenie polskie
