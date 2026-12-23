// Hand-maintained list of the 197 playable entries (193 UN members + VA, PS, XK, TW).
// Line format: id|a3|name|aliases(;)|continent|capital|capital aliases(;)|optional "lat,lon" override
// Continents: AF AS EU NA SA OC.  Capital coordinates come from Natural Earth populated
// places unless an override is given here (see build log for cross-check vs Wikidata).
const RAW = `
DZ|DZA|Algeria||AF|Algiers|Alger;El Djazair
AO|AGO|Angola||AF|Luanda|
BJ|BEN|Benin||AF|Porto-Novo|Cotonou
BW|BWA|Botswana||AF|Gaborone|
BF|BFA|Burkina Faso|Burkina|AF|Ouagadougou|
BI|BDI|Burundi||AF|Gitega|Bujumbura|-3.4283,29.925
CV|CPV|Cabo Verde|Cape Verde|AF|Praia|
CM|CMR|Cameroon|Cameroun|AF|Yaoundé|
CF|CAF|Central African Republic|CAR;Centrafrique|AF|Bangui|
TD|TCD|Chad|Tchad|AF|N'Djamena|Ndjamena
KM|COM|Comoros|Comores|AF|Moroni|
CD|COD|DR Congo|Democratic Republic of the Congo;Democratic Republic of Congo;DRC;D.R. Congo;Congo DR;Congo-Kinshasa;Congo Kinshasa;Congo (Kinshasa);Congo, Democratic Republic of the;Zaire|AF|Kinshasa|
CG|COG|Republic of the Congo|Congo;Republic of Congo;Congo Republic;Congo-Brazzaville;Congo Brazzaville;Congo (Brazzaville);ROC|AF|Brazzaville|
CI|CIV|Ivory Coast|Côte d'Ivoire;Cote d Ivoire;Cote dIvoire|AF|Yamoussoukro|Abidjan
DJ|DJI|Djibouti||AF|Djibouti|Djibouti City
EG|EGY|Egypt||AF|Cairo|Al Qahirah
GQ|GNQ|Equatorial Guinea|Guinea Ecuatorial|AF|Ciudad de la Paz|Malabo;Oyala;Djibloho|1.589,10.822
ER|ERI|Eritrea||AF|Asmara|Asmera
SZ|SWZ|Eswatini|Swaziland;eSwatini|AF|Mbabane|Lobamba
ET|ETH|Ethiopia||AF|Addis Ababa|Addis Abeba
GA|GAB|Gabon||AF|Libreville|
GM|GMB|Gambia|The Gambia|AF|Banjul|
GH|GHA|Ghana||AF|Accra|
GN|GIN|Guinea|Guinea-Conakry;Guinea Conakry|AF|Conakry|
GW|GNB|Guinea-Bissau|Guinea Bissau|AF|Bissau|
KE|KEN|Kenya||AF|Nairobi|
LS|LSO|Lesotho||AF|Maseru|
LR|LBR|Liberia||AF|Monrovia|
LY|LBY|Libya||AF|Tripoli|
MG|MDG|Madagascar||AF|Antananarivo|Tananarive
MW|MWI|Malawi||AF|Lilongwe|
ML|MLI|Mali||AF|Bamako|
MR|MRT|Mauritania||AF|Nouakchott|
MU|MUS|Mauritius||AF|Port Louis|
MA|MAR|Morocco|Maroc|AF|Rabat|
MZ|MOZ|Mozambique||AF|Maputo|
NA|NAM|Namibia||AF|Windhoek|
NE|NER|Niger||AF|Niamey|
NG|NGA|Nigeria||AF|Abuja|
RW|RWA|Rwanda||AF|Kigali|
ST|STP|São Tomé and Príncipe|Sao Tome;São Tomé|AF|São Tomé|
SN|SEN|Senegal||AF|Dakar|
SC|SYC|Seychelles||AF|Victoria|
SL|SLE|Sierra Leone||AF|Freetown|
SO|SOM|Somalia||AF|Mogadishu|Muqdisho
ZA|ZAF|South Africa|RSA;S. Africa|AF|Pretoria|Cape Town;Bloemfontein;Tshwane
SS|SSD|South Sudan|S. Sudan|AF|Juba|
SD|SDN|Sudan||AF|Khartoum|
TZ|TZA|Tanzania||AF|Dodoma|Dar es Salaam
TG|TGO|Togo||AF|Lomé|
TN|TUN|Tunisia||AF|Tunis|
UG|UGA|Uganda||AF|Kampala|
ZM|ZMB|Zambia||AF|Lusaka|
ZW|ZWE|Zimbabwe||AF|Harare|
AF|AFG|Afghanistan||AS|Kabul|
AM|ARM|Armenia||AS|Yerevan|Erevan
AZ|AZE|Azerbaijan||AS|Baku|
BH|BHR|Bahrain||AS|Manama|
BD|BGD|Bangladesh||AS|Dhaka|Dacca
BT|BTN|Bhutan||AS|Thimphu|Thimpu
BN|BRN|Brunei|Brunei Darussalam|AS|Bandar Seri Begawan|
KH|KHM|Cambodia|Kampuchea|AS|Phnom Penh|
CN|CHN|China|People's Republic of China;PRC|AS|Beijing|Peking
GE|GEO|Georgia||AS|Tbilisi|
IN|IND|India|Bharat|AS|New Delhi|Delhi
ID|IDN|Indonesia||AS|Jakarta|Djakarta
IR|IRN|Iran|Islamic Republic of Iran;Persia|AS|Tehran|Teheran
IQ|IRQ|Iraq||AS|Baghdad|
IL|ISR|Israel||AS|Jerusalem|Tel Aviv
JP|JPN|Japan||AS|Tokyo|
JO|JOR|Jordan||AS|Amman|
KZ|KAZ|Kazakhstan||AS|Astana|Nur-Sultan;Nursultan
KW|KWT|Kuwait||AS|Kuwait City|Kuwait;Al Kuwait
KG|KGZ|Kyrgyzstan|Kyrgyz Republic;Kirghizia|AS|Bishkek|
LA|LAO|Laos|Lao PDR;Lao People's Democratic Republic;Lao|AS|Vientiane|
LB|LBN|Lebanon||AS|Beirut|
MY|MYS|Malaysia||AS|Kuala Lumpur|Putrajaya;KL
MV|MDV|Maldives||AS|Malé|
MN|MNG|Mongolia||AS|Ulaanbaatar|Ulan Bator
MM|MMR|Myanmar|Burma|AS|Naypyidaw|Nay Pyi Taw;Naypyitaw
NP|NPL|Nepal||AS|Kathmandu|
KP|PRK|North Korea|DPRK;Democratic People's Republic of Korea;Korea, North;N. Korea|AS|Pyongyang|
OM|OMN|Oman||AS|Muscat|
PK|PAK|Pakistan||AS|Islamabad|
PS|PSE|Palestine|State of Palestine;Palestinian Territories;Palestinian Territory|AS|Ramallah|East Jerusalem
PH|PHL|Philippines|The Philippines|AS|Manila|
QA|QAT|Qatar||AS|Doha|
SA|SAU|Saudi Arabia|KSA|AS|Riyadh|
SG|SGP|Singapore||AS|Singapore|Singapore City
KR|KOR|South Korea|Republic of Korea;Korea;ROK;Korea, South;S. Korea|AS|Seoul|
LK|LKA|Sri Lanka||AS|Sri Jayawardenepura Kotte|Colombo;Kotte;Sri Jayewardenepura Kotte
SY|SYR|Syria|Syrian Arab Republic|AS|Damascus|
TW|TWN|Taiwan|Republic of China;ROC (Taiwan);Chinese Taipei|AS|Taipei|
TJ|TJK|Tajikistan||AS|Dushanbe|
TH|THA|Thailand||AS|Bangkok|Krung Thep
TL|TLS|Timor-Leste|East Timor;Timor Leste|AS|Dili|
TR|TUR|Turkey|Türkiye;Turkiye|AS|Ankara|
TM|TKM|Turkmenistan||AS|Ashgabat|Ashkhabad
AE|ARE|United Arab Emirates|UAE;Emirates|AS|Abu Dhabi|
UZ|UZB|Uzbekistan||AS|Tashkent|
VN|VNM|Vietnam|Viet Nam|AS|Hanoi|Ha Noi
YE|YEM|Yemen||AS|Sanaa|Sana'a;Sana
AL|ALB|Albania||EU|Tirana|Tiranë
AD|AND|Andorra||EU|Andorra la Vella|
AT|AUT|Austria||EU|Vienna|Wien
BY|BLR|Belarus|Byelorussia|EU|Minsk|
BE|BEL|Belgium||EU|Brussels|Bruxelles
BA|BIH|Bosnia and Herzegovina|Bosnia;Bosnia-Herzegovina;BiH|EU|Sarajevo|
BG|BGR|Bulgaria||EU|Sofia|
HR|HRV|Croatia||EU|Zagreb|
CY|CYP|Cyprus||EU|Nicosia|Lefkosia
CZ|CZE|Czechia|Czech Republic|EU|Prague|Praha
DK|DNK|Denmark||EU|Copenhagen|
EE|EST|Estonia||EU|Tallinn|
FI|FIN|Finland||EU|Helsinki|
FR|FRA|France||EU|Paris|
DE|DEU|Germany|Deutschland|EU|Berlin|
GR|GRC|Greece|Hellas|EU|Athens|
HU|HUN|Hungary||EU|Budapest|
IS|ISL|Iceland||EU|Reykjavík|
IE|IRL|Ireland|Republic of Ireland;Eire|EU|Dublin|
IT|ITA|Italy||EU|Rome|Roma
XK|XKX|Kosovo||EU|Pristina|Prishtina;Priština
LV|LVA|Latvia||EU|Riga|
LI|LIE|Liechtenstein||EU|Vaduz|
LT|LTU|Lithuania||EU|Vilnius|
LU|LUX|Luxembourg||EU|Luxembourg|Luxembourg City
MT|MLT|Malta||EU|Valletta|
MD|MDA|Moldova|Republic of Moldova|EU|Chișinău|Kishinev
MC|MCO|Monaco||EU|Monaco|Monaco-Ville
ME|MNE|Montenegro||EU|Podgorica|Cetinje
NL|NLD|Netherlands|The Netherlands;Holland|EU|Amsterdam|The Hague;Den Haag
MK|MKD|North Macedonia|Macedonia;N. Macedonia|EU|Skopje|
NO|NOR|Norway||EU|Oslo|
PL|POL|Poland||EU|Warsaw|Warszawa
PT|PRT|Portugal||EU|Lisbon|Lisboa
RO|ROU|Romania||EU|Bucharest|
RU|RUS|Russia|Russian Federation|EU|Moscow|Moskva
SM|SMR|San Marino||EU|San Marino|City of San Marino
RS|SRB|Serbia||EU|Belgrade|Beograd
SK|SVK|Slovakia|Slovak Republic|EU|Bratislava|
SI|SVN|Slovenia||EU|Ljubljana|
ES|ESP|Spain|España|EU|Madrid|
SE|SWE|Sweden||EU|Stockholm|
CH|CHE|Switzerland||EU|Bern|Berne
UA|UKR|Ukraine||EU|Kyiv|Kiev
GB|GBR|United Kingdom|UK;U.K.;Great Britain;Britain;GB;United Kingdom of Great Britain and Northern Ireland|EU|London|
VA|VAT|Vatican City|Vatican;Holy See;Vatican City State|EU|Vatican City|Vatican
AG|ATG|Antigua and Barbuda|Antigua|NA|Saint John's|St. John's;St John's;Saint Johns;St Johns
BS|BHS|Bahamas|The Bahamas|NA|Nassau|
BB|BRB|Barbados||NA|Bridgetown|
BZ|BLZ|Belize||NA|Belmopan|
CA|CAN|Canada||NA|Ottawa|
CR|CRI|Costa Rica||NA|San José|
CU|CUB|Cuba||NA|Havana|La Habana
DM|DMA|Dominica||NA|Roseau|
DO|DOM|Dominican Republic||NA|Santo Domingo|
SV|SLV|El Salvador||NA|San Salvador|
GD|GRD|Grenada||NA|Saint George's|St. George's;St George's;Saint Georges;St Georges
GT|GTM|Guatemala||NA|Guatemala City|Guatemala;Ciudad de Guatemala
HT|HTI|Haiti||NA|Port-au-Prince|Port au Prince
HN|HND|Honduras||NA|Tegucigalpa|
JM|JAM|Jamaica||NA|Kingston|
MX|MEX|Mexico||NA|Mexico City|Ciudad de México;CDMX;Mexico
NI|NIC|Nicaragua||NA|Managua|
PA|PAN|Panama||NA|Panama City|Panama;Ciudad de Panamá
KN|KNA|Saint Kitts and Nevis|St. Kitts;Saint Kitts|NA|Basseterre|
LC|LCA|Saint Lucia||NA|Castries|
VC|VCT|Saint Vincent and the Grenadines|Saint Vincent;St. Vincent|NA|Kingstown|
TT|TTO|Trinidad and Tobago|Trinidad|NA|Port of Spain|Port-of-Spain
US|USA|United States|USA;US;U.S.;U.S.A.;United States of America;America|NA|Washington, D.C.|Washington;Washington DC;Washington D.C.;DC
AR|ARG|Argentina||SA|Buenos Aires|
BO|BOL|Bolivia||SA|Sucre|La Paz
BR|BRA|Brazil|Brasil|SA|Brasília|
CL|CHL|Chile||SA|Santiago|Santiago de Chile
CO|COL|Colombia||SA|Bogotá|
EC|ECU|Ecuador||SA|Quito|
GY|GUY|Guyana||SA|Georgetown|
PY|PRY|Paraguay||SA|Asunción|
PE|PER|Peru||SA|Lima|
SR|SUR|Suriname|Surinam|SA|Paramaribo|
UY|URY|Uruguay||SA|Montevideo|
VE|VEN|Venezuela||SA|Caracas|
AU|AUS|Australia||OC|Canberra|
FJ|FJI|Fiji||OC|Suva|
KI|KIR|Kiribati||OC|South Tarawa|Tarawa;Bairiki
MH|MHL|Marshall Islands|Marshalls|OC|Majuro|
FM|FSM|Micronesia|Federated States of Micronesia;FSM|OC|Palikir|
NR|NRU|Nauru||OC|Yaren|Yaren District|-0.5477,166.9209
NZ|NZL|New Zealand|Aotearoa;NZ|OC|Wellington|
PW|PLW|Palau|Belau|OC|Ngerulmud|Melekeok
PG|PNG|Papua New Guinea|PNG|OC|Port Moresby|
WS|WSM|Samoa|Western Samoa|OC|Apia|
SB|SLB|Solomon Islands|Solomons|OC|Honiara|
TO|TON|Tonga||OC|Nuku'alofa|Nukuʻalofa
TV|TUV|Tuvalu||OC|Funafuti|
VU|VUT|Vanuatu||OC|Port Vila|Port-Vila
`;
const CONT = { AF: 'Africa', AS: 'Asia', EU: 'Europe', NA: 'North America', SA: 'South America', OC: 'Oceania' };
export const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ʻ’‘`]/g, "'").replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/đ/g, 'd').replace(/ł/g, 'l');
// alias expansion: accent-free spellings, Saint/St, and/&, apostrophe-free
function expand(primary, list) {
  const out = new Set();
  const add = s => { s = s.trim(); if (s) out.add(s); };
  for (const s of [primary, ...list]) {
    const base = [s, fold(s)];
    for (const b of base) {
      add(b);
      if (/\bSaint\b/.test(b)) { add(b.replace(/\bSaint\b/g, 'St')); add(b.replace(/\bSaint\b/g, 'St.')); }
      if (/\bSt\.? /.test(b)) add(b.replace(/\bSt\.? /g, 'Saint '));
      if (/ and /.test(b)) add(b.replace(/ and /g, ' & '));
      if (/['-]/.test(b)) { add(b.replace(/'/g, '')); add(b.replace(/-/g, ' ')); }
    }
  }
  for (const s of [...out]) { if (/\bSaint\b/.test(s) && / and /.test(s)) { out.add(s.replace(/\bSaint\b/g, 'St').replace(/ and /g, ' & ')); } }
  out.delete(primary);
  return [...out];
}
export const TABLE = RAW.trim().split('\n').map(l => {
  const [id, a3, name, alt, cont, cap, capAlt, ll] = l.split('|');
  if (!CONT[cont]) throw new Error('bad line ' + l);
  const o = { id, a3, name, alt: expand(name, alt ? alt.split(';') : []), continent: CONT[cont], capital: { name: cap, alt: expand(cap, capAlt ? capAlt.split(';') : []) } };
  if (ll) { const [lat, lon] = ll.split(',').map(Number); o.capital.lat = lat; o.capital.lon = lon; }
  return o;
});
