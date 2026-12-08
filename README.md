# Serial Scanner (GLPI plugin)

Skanowanie numerów seryjnych telefonem, prosto w GLPI. Bez aplikacji i bez tokenów API: strona działa na zwykłej sesji GLPI i uprawnieniach użytkownika.

## Jak to wygląda

Podgląd ekranów na telefonie (makiety interfejsu wtyczki, nie zrzuty z działającego GLPI):

| Skanowanie | Brak trafienia: zapis numeru |
|---|---|
| ![Skanowanie](docs/screenshots/1-skanowanie.png) | ![Zapis numeru](docs/screenshots/2-zapis-numeru.png) |

## Co robi

1. Otwierasz **Narzędzia > Skaner numerów seryjnych** w przeglądarce telefonu i włączasz aparat.
2. Domyślnie skaner czyta tylko **kody kreskowe** (tryb „Kod kreskowy (S/N)”), żeby kod QR obok nie przeszkadzał. Przełącznik „Wszystkie kody” włącza też QR i Data Matrix. Skaner przeszukuje cały obraz (także lekko przechylony), więc nie trzeba dokładnie celować; na Androidzie używa też wbudowanego czytnika kodów telefonu. Są przyciski przybliżenia i latarki (jeśli telefon je obsługuje), a dotknięcie obrazu wyostrza. Skanujesz kod kreskowy lub QR (Code 128, Code 39, EAN, UPC, ITF, Data Matrix, QR, PDF417). Numer można też wpisać ręcznie.
3. Wtyczka szuka sprzętu po **numerze seryjnym i numerze inwentarzowym** w: komputerach, monitorach, telefonach, drukarkach, urządzeniach sieciowych i peryferiach, tylko w Twoich jednostkach.
   - Nad i pod każdym wynikiem jest duży, wypełniony przycisk **„Nowe skanowanie”**: czyści wynik i od razu włącza aparat do następnego sprzętu.
   - Jedno trafienie: pokazuje sprzęt z dużymi, kolorowymi polami Tak/Nie (np. LADP) i przycisk „Otwórz kartę sprzętu”. Nie przekierowuje samo.
   - Przy każdym znalezionym sprzęcie widać pola Tak/Nie z wtyczki Fields (np. **LADP**, BYOD z bloku „IT Info”) jako zielony ✓ albo czerwony ✗.
   - Kilka trafień: pokazuje listę.
   - Brak trafień: proponuje **dodanie nowego sprzętu** z tym numerem (numer seryjny wpisany automatycznie, typ, nazwa, nr inwentarzowy, lokalizacja, status; trafia do bieżącej jednostki). W formularzu dodawania jest też przycisk „Sprawdź gwarancję na stronie ASUS” i duże przyciski „LADP: Nie/Tak” i „BYOD: Nie/Tak” (dotknięcie zmienia czerwony na zielony) (pola Tak/Nie z wtyczki Fields dla wybranego typu), zapisywane razem z nowym sprzętem. Po dodaniu skaner od razu pokazuje nowy sprzęt z polami LADP/BYOD, sprawdzaniem gwarancji ASUS i przyciskami „Ustaw …: Tak”, tak samo jak przy sprzęcie, który już był w bazie. Zapis numeru do istniejącego sprzętu (jako S/N albo nr inwentarzowy) jest schowany pod przyciskiem „Albo zapisz numer do istniejącego sprzętu”, żeby przy nowym sprzęcie nie pytał o wybór sprzętu. Istniejący numer nadpisze tylko po zaznaczeniu „Nadpisz”. Zmiana trafia do historii sprzętu.

**LADP z gwarancji ASUS:** przy znalezionym sprzęcie (producent ASUS albo nieustawiony) jest przycisk **„Sprawdź gwarancję na stronie ASUS”**. Otwiera stronę [ASUS Warranty Status Inquiry](https://www.asus.com/support/warranty-status-inquiry/) i kopiuje numer seryjny do schowka. Wklejasz go, zaznaczasz zgodę i patrzysz na wiersz „Accidental Damage Protection”. Na telefonie przytrzymaj pole numeru na stronie ASUS i wybierz „Wklej” (strona ASUS nie pozwala wpisać numeru za Ciebie). Potem wracasz i jednym przyciskiem ustawiasz **LADP: Tak/Nie** (to samo dla innych pól Tak/Nie). Gdy sprzęt nie ma LADP, pod spodem pojawia się ostrzeżenie, że przy naprawie potrzebny jest laptop zastępczy. Przy zeskanowanym numerze jest przycisk „Kopiuj”. Zmiana zapisuje się w polu wtyczki Fields, a wtyczka Device Timeline od razu odnotowuje, kto ją zrobił. ASUS nie udostępnia publicznego API, więc samego sprawdzenia nie da się zautomatyzować.

**Kody QR producentów (GS1):** gdy QR zawiera link w standardzie GS1 (np. `https://dpp.asus.com/01/<GTIN>/21/<numer>`) albo ciąg `(01)...(21)...`, wtyczka bierze z niego numer seryjny (pole 21), a nie cały link. Uwaga: ASUS w tym miejscu podaje zakodowany identyfikator, a nie numer z naklejki. Wtedy skanuj kod kreskowy obok napisu „S/N”. Prefiksy typu `S/N:` i `Serial No.` są obcinane.

**Najpierw sprzęt:** wtyczka jest tylko w menu **Narzędzia** (od 1.8.0 nie ma już zakładki na karcie sprzętu). Link `.../plugins/serialscanner/front/scan.php?itemtype=Computer&id=12` otwiera skaner od razu w trybie zapisu numeru do tego komputera.

## Wymagania

- GLPI 10.0, 11.0 lub 12.0, PHP 8.1+
- GLPI otwarte przez **HTTPS** (przeglądarka nie da dostępu do aparatu przez HTTP)

## Instalacja

1. Skopiuj folder `serialscanner` do katalogu `plugins/` GLPI (lub rozpakuj `serialscanner-1.12.2.zip`).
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
