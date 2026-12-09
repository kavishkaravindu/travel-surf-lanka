// Master list of destinations: one record per real place, however many categories list it.
// Columns: slug | name | primary category | additional categories | province | district | Wikipedia title | OpenStreetMap search
// Categories: beach wildlife hiking waterfall culture adventure tea lakes islands gardens
const ROWS = `
yala | Yala National Park | wildlife | | Southern | Hambantota | Yala National Park | Palatupana Yala National Park entrance
wilpattu | Wilpattu National Park | wildlife | | North Western | Puttalam | Wilpattu National Park | Hunuwilagama Wilpattu
minneriya | Minneriya National Park | wildlife | | North Central | Polonnaruwa | Minneriya National Park | Minneriya National Park entrance
kaudulla | Kaudulla National Park | wildlife | | North Central | Polonnaruwa | Kaudulla National Park | Kaudulla National Park entrance
udawalawe | Udawalawe National Park | wildlife | | Sabaragamuwa | Ratnapura | Udawalawe National Park | Udawalawe National Park entrance
kumana | Kumana National Park | wildlife | | Eastern | Ampara | Kumana National Park | Kumana National Park entrance Okanda
bundala | Bundala National Park | wildlife | lakes | Southern | Hambantota | Bundala National Park | Bundala National Park entrance
gal-oya | Gal Oya National Park | wildlife | lakes,adventure | Eastern | Ampara | Gal Oya National Park | Inginiyagala
wasgamuwa | Wasgamuwa National Park | wildlife | | Central | Matale | Wasgamuwa National Park | Wasgamuwa National Park entrance
maduru-oya | Maduru Oya National Park | wildlife | lakes | Eastern | Ampara | Maduru Oya National Park | Maduru Oya National Park
horton-plains | Horton Plains National Park | wildlife | hiking | Central | Nuwara Eliya | Horton Plains National Park | Horton Plains National Park visitor centre
sinharaja | Sinharaja Forest Reserve | wildlife | hiking,adventure | Sabaragamuwa | Ratnapura | Sinharaja Forest Reserve | Kudawa Sinharaja entrance
kanneliya | Kanneliya Forest Reserve | wildlife | hiking,waterfall | Southern | Galle | Kanneliya-Dediyagala-Nakiyadeniya | Kanneliya Forest Reserve
pigeon-island | Pigeon Island National Park | wildlife | islands,adventure,beach | Eastern | Trincomalee | Pigeon Island National Park | Pigeon Island Nilaveli
sigiriya | Sigiriya Rock Fortress | culture | hiking | Central | Matale | Sigiriya | Sigiriya rock
pidurangala | Pidurangala Rock | hiking | culture | Central | Matale | Pidurangala Vihara | Pidurangala Rock
ambuluwawa | Ambuluwawa Tower | hiking | | Central | Kandy | Ambuluwawa | Ambuluwawa tower
ella-rock | Ella Rock | hiking | | Uva | Badulla | Ella Rock | Ella Rock
little-adams-peak | Little Adam's Peak | hiking | | Uva | Badulla | Little Adam's Peak | Little Adam's Peak Ella
adams-peak | Adam's Peak (Sri Pada) | hiking | culture | Sabaragamuwa | Ratnapura / Nuwara Eliya | Adam's Peak | Sri Pada Adam's Peak
knuckles | Knuckles Mountain Range | hiking | adventure,wildlife | Central | Matale / Kandy | Knuckles Mountain Range | Knuckles Mountain Range
riverston | Riverston | hiking | | Central | Matale | Riverston | Riverston Matale
meemure | Meemure Village | hiking | adventure | Central | Kandy | Meemure | Meemure
worlds-end | World's End | hiking | | Central | Nuwara Eliya | World's End, Sri Lanka | World's End Horton Plains
liptons-seat | Lipton's Seat | hiking | tea | Uva | Badulla | Lipton's Seat | Lipton's Seat
ella | Ella | hiking | tea | Uva | Badulla | Ella, Sri Lanka | Ella Badulla
ohiya | Ohiya | hiking | tea | Uva | Badulla | Ohiya | Ohiya railway station
haputale | Haputale | hiking | tea | Uva | Badulla | Haputale | Haputale
belihuloya | Belihuloya | hiking | waterfall,adventure | Sabaragamuwa | Ratnapura | Belihuloya | Belihuloya
namunukula | Namunukula Mountain | hiking | | Uva | Badulla | Namunukula | Namunukula mountain
bible-rock | Bible Rock | hiking | | Sabaragamuwa | Kegalle | Bible Rock | Bathalegala
diyaluma-upper-falls | Diyaluma Upper Falls | hiking | waterfall,adventure | Uva | Badulla | | Upper Diyaluma Falls
nine-arch | Nine Arch Bridge | hiking | tea,culture | Uva | Badulla | Nine Arch Bridge | Nine Arches Bridge Ella
diyaluma-falls | Diyaluma Falls | waterfall | adventure | Uva | Badulla | Diyaluma Falls | Diyaluma Falls
ravana-falls | Ravana Falls | waterfall | | Uva | Badulla | Ravana Falls | Ravana Falls Ella
bambarakanda-falls | Bambarakanda Falls | waterfall | hiking | Uva | Badulla | Bambarakanda Falls | Bambarakanda Falls
dunhinda-falls | Dunhinda Falls | waterfall | | Uva | Badulla | Dunhinda Falls | Dunhinda Falls
bakers-falls | Baker's Falls | waterfall | hiking | Central | Nuwara Eliya | Baker's Falls | Baker's Falls
st-clairs-falls | St. Clair's Falls | waterfall | tea | Central | Nuwara Eliya | St. Clair's Falls | St. Clair's Falls
devon-falls | Devon Falls | waterfall | tea | Central | Nuwara Eliya | Devon Falls | Devon Falls
lovers-leap-falls | Lover's Leap Falls | waterfall | hiking | Central | Nuwara Eliya | Lovers Leap | Lover's Leap waterfall Nuwara Eliya
bopath-ella | Bopath Ella | waterfall | | Sabaragamuwa | Ratnapura | Bopath Ella Falls | Bopath Ella
laxapana-falls | Laxapana Falls | waterfall | | Central | Nuwara Eliya | Laxapana Falls | Laxapana Falls
sera-ella | Sera Ella | waterfall | hiking | Central | Matale | Sera Ella | Sera Ella
aberdeen-falls | Aberdeen Falls | waterfall | | Central | Nuwara Eliya | Aberdeen Falls | Aberdeen Falls
gartmore-falls | Gartmore Falls | waterfall | tea | Central | Nuwara Eliya | Gartmore Falls | Gartmore Falls
bomburu-ella | Bomburu Ella | waterfall | hiking | Central | Nuwara Eliya | Bomburu Ella | Bomburu Ella
kirindi-ella | Kirindi Ella | waterfall | | Sabaragamuwa | Ratnapura | Kirindi Ella | Kirindi Ella
hunnas-falls | Hunnas Falls | waterfall | | Central | Matale | Hunnas Falls | Hunnas Falls
dunsinane-falls | Dunsinane Falls | waterfall | tea | Central | Nuwara Eliya | Dunsinane Falls | Dunsinane Falls
negombo | Negombo Beach | beach | | Western | Gampaha | Negombo | Negombo Beach Park
tangalle | Tangalle Beach | beach | wildlife | Southern | Hambantota | Tangalle | Tangalle beach
hiriketiya | Hiriketiya Beach | beach | adventure | Southern | Matara | Hiriketiya | Hiriketiya Beach
mirissa | Mirissa Beach | beach | adventure,wildlife | Southern | Matara | Mirissa | Mirissa Beach
weligama | Weligama Beach | beach | adventure | Southern | Matara | Weligama | Weligama Beach
unawatuna | Unawatuna Beach | beach | | Southern | Galle | Unawatuna | Unawatuna Beach
hikkaduwa | Hikkaduwa Beach | beach | adventure,wildlife | Southern | Galle | Hikkaduwa | Hikkaduwa Beach
arugam-bay | Arugam Bay | beach | adventure | Eastern | Ampara | Arugam Bay | Arugam Bay
nilaveli | Nilaveli Beach | beach | | Eastern | Trincomalee | Nilaveli | Nilaveli Beach
uppuveli | Uppuveli Beach | beach | | Eastern | Trincomalee | Uppuveli | Uppuveli Beach
pasikudah | Pasikudah Beach | beach | | Eastern | Batticaloa | Pasikudah | Pasikudah Beach
kalkudah | Kalkudah Beach | beach | | Eastern | Batticaloa | Kalkudah | Kalkudah Beach
kalpitiya | Kalpitiya | beach | adventure,wildlife | North Western | Puttalam | Kalpitiya | Kalpitiya
bentota | Bentota | beach | adventure | Southern | Galle | Bentota | Bentota Beach
dickwella-beach | Dickwella Beach | beach | | Southern | Matara | Dikwella | Dickwella Beach
kudawella-beach | Kudawella Beach | beach | | Southern | Hambantota | Hummanaya | Kudawella
rekawa-beach | Rekawa Beach | beach | wildlife | Southern | Hambantota | Rekawa | Rekawa Beach
polhena-beach | Polhena Beach | beach | | Southern | Matara | Polhena | Polhena Beach
dalawella-beach | Dalawella Beach | beach | | Southern | Galle | | Dalawella Beach
jungle-beach | Jungle Beach | beach | | Southern | Galle | | Jungle Beach Unawatuna
secret-beach-mirissa | Secret Beach Mirissa | beach | | Southern | Matara | | Secret Beach Mirissa
peanut-farm-beach | Peanut Farm Beach | beach | adventure | Eastern | Ampara | | Peanut Farm Arugam Bay
marble-beach | Marble Beach | beach | | Eastern | Trincomalee | Marble Beach, Sri Lanka | Marble Beach Trincomalee
casuarina-beach | Casuarina Beach | beach | | Northern | Jaffna | Casuarina Beach | Casuarina Beach Karainagar
koggala-beach | Koggala Beach | beach | | Southern | Galle | Koggala | Koggala Beach
anuradhapura | Anuradhapura Ancient City | culture | | North Central | Anuradhapura | Anuradhapura | Sri Maha Bodhi Anuradhapura
polonnaruwa | Polonnaruwa Ancient City | culture | | North Central | Polonnaruwa | Polonnaruwa | Polonnaruwa Vatadage
dambulla-cave-temple | Dambulla Cave Temple | culture | | Central | Matale | Dambulla cave temple | Dambulla cave temple
temple-of-the-tooth | Temple of the Tooth Relic | culture | | Central | Kandy | Temple of the Tooth | Sri Dalada Maligawa Kandy
galle-fort | Galle Fort | culture | | Southern | Galle | Galle Fort | Galle Fort
mihintale | Mihintale | culture | hiking | North Central | Anuradhapura | Mihintale | Mihintale
ritigala | Ritigala Forest Monastery | culture | hiking | North Central | Anuradhapura | Ritigala | Ritigala monastery
yapahuwa | Yapahuwa Rock Fortress | culture | hiking | North Western | Kurunegala | Yapahuwa | Yapahuwa
mulkirigala | Mulkirigala Rock Temple | culture | hiking | Southern | Hambantota | Mulkirigala Raja Maha Vihara | Mulkirigala
jaffna-fort | Jaffna Fort | culture | | Northern | Jaffna | Jaffna Fort | Jaffna Fort
nallur-kandaswamy-temple | Nallur Kandaswamy Temple | culture | | Northern | Jaffna | Nallur Kandaswamy temple | Nallur Kandaswamy Kovil
kelaniya-temple | Kelaniya Raja Maha Vihara | culture | | Western | Gampaha | Kelaniya Raja Maha Vihara | Kelaniya Raja Maha Vihara
ruwanwelisaya | Ruwanwelisaya | culture | | North Central | Anuradhapura | Ruwanwelisaya | Ruwanwelisaya
jetavanaramaya | Jetavanaramaya | culture | | North Central | Anuradhapura | Jetavanaramaya | Jetavanaramaya
isurumuniya | Isurumuniya Temple | culture | | North Central | Anuradhapura | Isurumuniya | Isurumuniya
gal-vihara | Gal Vihara | culture | | North Central | Polonnaruwa | Gal Vihara | Gal Vihara
lankatilaka-temple | Lankatilaka Temple | culture | | Central | Kandy | Lankatilaka Vihara | Lankatilaka Vihara Kandy
gadaladeniya-temple | Gadaladeniya Temple | culture | | Central | Kandy | Gadaladeniya Vihara | Gadaladeniya
aukana-buddha | Aukana Buddha Statue | culture | | North Central | Anuradhapura | Avukana Buddha statue | Aukana Buddha
dondra-head-lighthouse | Dondra Head Lighthouse | culture | | Southern | Matara | Dondra Head Lighthouse | Dondra Head Lighthouse
nuwara-eliya | Nuwara Eliya | tea | hiking | Central | Nuwara Eliya | Nuwara Eliya | Nuwara Eliya
hatton | Hatton | tea | | Central | Nuwara Eliya | Hatton, Sri Lanka | Hatton
bandarawela | Bandarawela | tea | | Uva | Badulla | Bandarawela | Bandarawela
talawakele | Talawakele | tea | | Central | Nuwara Eliya | Talawakelle | Talawakele
pedro-tea-estate | Pedro Tea Estate | tea | | Central | Nuwara Eliya | | Pedro Tea Factory Nuwara Eliya
damro-labookellie | Damro Labookellie Tea Centre | tea | | Central | Nuwara Eliya | | Damro Labookellie Tea Centre
bluefield-tea-gardens | Bluefield Tea Gardens | tea | | Central | Nuwara Eliya | | Blue Field Tea Gardens Ramboda
gregory-lake | Gregory Lake | lakes | tea,adventure | Central | Nuwara Eliya | Lake Gregory (Nuwara Eliya) | Lake Gregory Nuwara Eliya
castlereagh-reservoir | Castlereagh Reservoir | lakes | tea,adventure | Central | Nuwara Eliya | Castlereigh Dam | Castlereagh Reservoir
st-clairs-tea-estate | St. Clair's Tea Estate (Mlesna Tea Castle) | tea | | Central | Nuwara Eliya | | Mlesna Tea Castle St Clair
ambewela | Ambewela | tea | | Central | Nuwara Eliya | Ambewela | Ambewela Farm
pattipola | Pattipola | tea | hiking | Central | Nuwara Eliya | Pattipola railway station | Pattipola railway station
kitulgala | Kitulgala | adventure | | Sabaragamuwa | Kegalle | Kitulgala | Kitulgala
trincomalee | Trincomalee | adventure | beach,culture,wildlife | Eastern | Trincomalee | Trincomalee | Trincomalee
flying-ravana | Flying Ravana Adventure Park | adventure | | Uva | Badulla | | Flying Ravana Ella
bolgoda-lake | Bolgoda Lake | lakes | adventure | Western | Colombo | Bolgoda Lake | Bolgoda Lake
koggala-lake | Koggala Lake | lakes | adventure | Southern | Galle | Koggala Lagoon | Koggala Lake
madu-river | Madu River | lakes | adventure,wildlife | Southern | Galle | Madu Ganga | Madu Ganga Balapitiya
delft-island | Delft Island | islands | culture | Northern | Jaffna | Neduntheevu | Neduntivu
nainativu | Nainativu Island | islands | culture | Northern | Jaffna | Nainativu | Nainativu
mannar-island | Mannar Island | islands | culture,wildlife | Northern | Mannar | Mannar Island | Mannar Fort
baththalangunduwa | Baththalangunduwa Island | islands | | North Western | Puttalam | Baththalangunduwa | Baththalangunduwa
taprobane-island | Taprobane Island | islands | | Southern | Matara | Taprobane Island | Taprobane Island Weligama
madol-duwa | Madol Duwa | islands | culture | Southern | Galle | Madol Doova | Madol Duwa
sembuwatta-lake | Sembuwatta Lake | lakes | tea | Central | Matale | Sembuwatta Lake | Sembuwatta Lake
parakrama-samudraya | Parakrama Samudraya | lakes | culture | North Central | Polonnaruwa | Parakrama Samudra | Parakrama Samudra
kala-wewa | Kala Wewa | lakes | culture,wildlife | North Central | Anuradhapura | Kala Wewa | Kala Wewa
tissa-wewa | Tissa Wewa | lakes | culture | North Central | Anuradhapura | Tissa Wewa (Anuradhapura) | Tissa Wewa Anuradhapura
kandalama-lake | Kandalama Lake | lakes | | Central | Matale | Kandalama Reservoir | Kandalama Reservoir
negombo-lagoon | Negombo Lagoon | lakes | adventure | Western | Gampaha | Negombo Lagoon | Negombo Lagoon
puttalam-lagoon | Puttalam Lagoon | lakes | | North Western | Puttalam | Puttalam Lagoon | Puttalam Lagoon
batticaloa-lagoon | Batticaloa Lagoon | lakes | | Eastern | Batticaloa | Batticaloa Lagoon | Kallady Bridge
diyasaru-park | Diyasaru Park | gardens | lakes,wildlife | Western | Colombo | Diyasaru Park | Diyasaru Park
peradeniya-botanical-gardens | Peradeniya Royal Botanical Gardens | gardens | | Central | Kandy | Royal Botanical Gardens, Peradeniya | Royal Botanical Gardens Peradeniya
hakgala-botanical-garden | Hakgala Botanical Garden | gardens | | Central | Nuwara Eliya | Hakgala Botanical Garden | Hakgala Botanical Garden
seethawaka-botanical-garden | Seethawaka Wet Zone Botanical Garden | gardens | | Western | Colombo | Seethawaka Botanical Garden | Seethawaka Wet Zone Botanic Gardens
brief-garden | Brief Garden | gardens | culture | Western | Kalutara | Brief Garden | Brief Garden Bevis Bawa
lunuganga | Lunuganga Estate | gardens | culture | Southern | Galle | Lunuganga | Lunuganga
victoria-park-nuwara-eliya | Victoria Park, Nuwara Eliya | gardens | | Central | Nuwara Eliya | Victoria Park, Nuwara Eliya | Victoria Park Nuwara Eliya
viharamahadevi-park | Viharamahadevi Park | gardens | | Western | Colombo | Viharamahadevi Park | Viharamahadevi Park
pinnawala-elephant-orphanage | Pinnawala Elephant Orphanage | gardens | wildlife | Sabaragamuwa | Kegalle | Pinnawala Elephant Orphanage | Pinnawala Elephant Orphanage
millennium-elephant-foundation | Millennium Elephant Foundation | gardens | wildlife | Sabaragamuwa | Kegalle | Millennium Elephant Foundation | Millennium Elephant Foundation
elephant-transit-home | Elephant Transit Home, Udawalawe | gardens | wildlife | Sabaragamuwa | Ratnapura | Udawalawe Elephant Transfer Home | Elephant Transit Home Udawalawe
kosgoda-turtle | Kosgoda Turtle Conservation Projects | gardens | wildlife,beach | Southern | Galle | Kosgoda | Kosgoda Sea Turtle Conservation Project
jaffna | Jaffna | culture | | Northern | Jaffna | Jaffna | Jaffna Public Library
keerimalai-springs | Keerimalai Springs | culture | | Northern | Jaffna | Keerimalai | Keerimalai springs
nagadeepa-temple | Nagadeepa Temple | culture | islands | Northern | Jaffna | Nagadeepa Purana Vihara | Nagadeepa Purana Viharaya
point-pedro | Point Pedro | culture | beach | Northern | Jaffna | Point Pedro | Point Pedro Lighthouse
charty-beach | Charty Beach | beach | | Northern | Jaffna | | Chaddy Beach Velanai
manalkadu-sand-dunes | Manalkadu Sand Dunes | beach | | Northern | Jaffna | Manalkadu | Manalkadu
kankesanthurai-beach | Kankesanthurai Beach | beach | | Northern | Jaffna | Kankesanthurai | Kankesanthurai beach
adams-bridge | Adam's Bridge | islands | culture,beach | Northern | Mannar | Adam's Bridge | Adam's Bridge Talaimannar
talaimannar-lighthouse | Talaimannar Lighthouse | culture | | Northern | Mannar | Talaimannar Lighthouse | Talaimannar Lighthouse
pottuvil | Pottuvil | beach | adventure | Eastern | Ampara | Pottuvil | Pottuvil
panama | Panama | beach | wildlife | Eastern | Ampara | Panama, Sri Lanka | Panama Ampara
batticaloa | Batticaloa | culture | lakes | Eastern | Batticaloa | Batticaloa | Batticaloa Fort
fort-frederick | Fort Frederick | culture | | Eastern | Trincomalee | Fort Fredrick | Fort Frederick Trincomalee
swami-rock | Swami Rock | culture | | Eastern | Trincomalee | Koneswaram Temple | Koneswaram Temple
kuchchaveli | Kuchchaveli | beach | | Eastern | Trincomalee | Kuchchaveli | Kuchchaveli
`;
export const MASTER = ROWS.trim().split('\n').map(l => { const [slug, name, cat, cats, province, district, wiki, osm] = l.split('|').map(s => s.trim()); return { slug, name, cat, cats: cats ? cats.split(',') : [], province, district, wiki, osm }; });

// Every name in the brief, mapped to the record that holds it (so merged duplicates stay traceable).
export const ALIASES = { 'Kalpitiya Beach': 'kalpitiya', 'Bentota Beach': 'bentota', 'Pigeon Island': 'pigeon-island', 'Nilaveli': 'nilaveli', 'Uppuveli': 'uppuveli', 'Pasikudah': 'pasikudah', 'Kalkudah': 'kalkudah', 'Kumana': 'kumana', 'Nallur': 'nallur-kandaswamy-temple', 'Mannar': 'mannar-island', 'Diyasaru Park Wetland': 'diyasaru-park', 'Temple of the Tooth Relic – Kandy': 'temple-of-the-tooth', 'Victoria Park – Nuwara Eliya': 'victoria-park-nuwara-eliya', 'Elephant Transit Home – Udawalawe': 'elephant-transit-home', 'Madu River Boat Safari': 'madu-river' };
