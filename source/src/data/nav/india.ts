// India: real navigation data from the AIP India (Airports Authority of India).
//
// Sources (see SOURCES below for amendment, effective date and URL):
//  - ENR 4.1, radio navigation aids en-route: VOR/DVOR/DME and NDB stations.
//  - ENR 4.4, name-code designators for significant points: five-letter
//    waypoints with the ATS routes (airways) they are on.
// Coordinates are kept exactly as printed (DDMMSS N DDDMMSS E, WGS-84) so every
// record can be checked against the AIP line by line. Routes struck through
// in the AIP (withdrawn) are left out.
//
// Coverage: the AIP pages were read region by region; only the boxes listed
// in COVERAGE (around Mumbai and Bengaluru) were extracted, so the dataset is
// complete there and empty elsewhere. To extend it, add the AIP rows for a
// new box and list the box in COVERAGE; airports there pick the points up by
// themselves (see airspace.ts).
//
// Not here yet: terminal procedures (SIDs and STARs, AD 2.24). India publishes
// them as PDF charts; until they are transcribed into PROCEDURES, departure
// and arrival gates are chosen from the en-route data (airspace.ts).

import type { Coverage, NavDataset, NavSource, Navaid, Waypoint } from './types.js';

const ENR41 = 'IN-ENR4.1';
const ENR44 = 'IN-ENR4.4';
/** Independent check: OurAirports navaids.csv (public domain, community-maintained), read 2026-12-08; positions within 0.5 nm. */
const OA = 'OurAirports navaids.csv (2026-12-08)';

const SOURCES: NavSource[] = [
  {
    id: ENR41,
    authority: 'Airports Authority of India (AAI), Aeronautical Information Management',
    title: 'AIP India, ENR 4.1 Radio navigation aids - en-route',
    url: 'https://aim-india.aai.aero/eaip/eaip-v2-11-2026/eAIP/IN-ENR%204.1-en-GB.html',
    amendment: 'AIRAC AMDT 11-26',
    effective: '2026-11-26',
    retrieved: '2026-12-08',
    notes:
      'Stations in the coverage boxes. Types from the station names (the table has no type column); SAI (Sri Sathya Sai, Puttaparthi) printed without a type, ' +
      '241 kHz, so an NDB, as OurAirports also lists it. OZAR VOR/DME frequency is printed "115.600KHZ", read as MHz. BIA matches AD 2.19 VOBL (AMDT 04-26). ' +
      'Against OurAirports: nine stations agree within 0.2 nm (checkedAgainst); AAU (0.7 nm), SG (1.5 nm) and TTP (1.4 nm) differ and KL there is another station, ' +
      'so the AIP position is kept (OurAirports is not authoritative and may predate a relocation); the rest are not in OurAirports.',
  },
  {
    id: ENR44,
    authority: 'Airports Authority of India (AAI), Aeronautical Information Management',
    title: 'AIP India, ENR 4.4 Name-code designators for significant points',
    url: 'https://aim-india.aai.aero/eaip/eaip-v2-11-2026/eAIP/IN-ENR%204.4-en-GB.html',
    amendment: 'AIRAC AMDT 10-26 (unchanged in the AMDT 11-26 edition)',
    effective: '2026-10-29',
    retrieved: '2026-12-08',
    notes:
      'Rows in the coverage boxes, read in several overlapping passes (by area and by first letter) and merged; every pass that found a point gave the same ' +
      'coordinates. Routes struck through in the AIP (ADKAL W42 and W93, NUVTI W115 and W92, TEGUT V7 and W92) are left out as withdrawn.',
  },
];

const COVERAGE: Coverage[] = [
  { label: 'Mumbai region', south: 17, west: 71, north: 22, east: 76 },
  { label: 'Bengaluru region', south: 11, west: 75, north: 16, east: 80 },
];

const NAVAIDS: Navaid[] = [
  { ident: 'AAU', name: 'AURANGABAD', type: 'DVOR/DME', freq: '116.300 MHz', channel: '110X', coord: '195139.17N 0752421.81E', source: ENR41 },
  { ident: 'BVR', name: 'BHAVNAGAR', type: 'DVOR/DME', freq: '114.100 MHz', channel: '88X', coord: '214502.32N 0721122.79E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'DMN', name: 'DAMAN', type: 'DVOR/DME', freq: '113.300 MHz', channel: '80X', coord: '202632.52N 0725115.95E', source: ENR41 },
  { ident: 'JLG', name: 'JALGAON', type: 'DVOR/DME', freq: '117.500 MHz', channel: '122X', coord: '205750.57N 0753805.28E', source: ENR41 },
  { ident: 'BBB', name: 'MUMBAI', type: 'DVOR/DME', freq: '116.600 MHz', channel: '113X', coord: '190511.19N 0725227.12E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'NMB', name: 'NAVI MUMBAI', type: 'VOR/DME', freq: '117.800 MHz', channel: '125X', coord: '185855.75N 0730359.54E', source: ENR41 },
  { ident: 'OZR', name: 'OZAR', type: 'NDB', freq: '324 kHz', coord: '200627.12N 0735435.58E', source: ENR41 },
  { ident: 'OJR', name: 'OZAR', type: 'VOR/DME', freq: '115.600 MHz', channel: '103X', coord: '200727.12N 0735548.72E', source: ENR41 },
  { ident: 'PPN', name: 'PUNE', type: 'DVOR/DME', freq: '114.600 MHz', channel: '93X', coord: '183504.40N 0735444.75E', source: ENR41 },
  { ident: 'SRD', name: 'SHIRDI', type: 'DVOR/DME', freq: '112.000 MHz', channel: '57X', coord: '194117.81N 0742347.28E', source: ENR41 },
  { ident: 'SO', name: 'SOLAPUR', type: 'NDB', freq: '345 kHz', coord: '173732.87N 0755555.40E', source: ENR41 },
  { ident: 'SG', name: 'SONGARH', type: 'NDB', freq: '358 kHz', coord: '210838.64N 0733330.02E', source: ENR41 },
  { ident: 'SUR', name: 'SURAT', type: 'DVOR/DME', freq: '112.200 MHz', channel: '59X', coord: '210642.06N 0724409.57E', source: ENR41 },
  { ident: 'BBI', name: 'BELLARY', type: 'DVOR/DME', freq: '112.800 MHz', channel: '75X', coord: '150955.33N 0765248.40E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'BBG', name: 'BENGALURU (HAL)', type: 'DVOR/DME', freq: '115.500 MHz', channel: '102X', coord: '125657.87N 0774051.06E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'BIA', name: 'BENGALURU', type: 'DVOR/DME', freq: '116.800 MHz', channel: '115X', coord: '131232.91N 0774140.87E', source: ENR41, checkedAgainst: ['AIP India AD 2.19 VOBL, AMDT 04-26'] },
  { ident: 'CCB', name: 'COIMBATORE', type: 'DVOR/DME', freq: '112.900 MHz', channel: '76X', coord: '110159.08N 0770255.09E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'CB', name: 'COIMBATORE', type: 'NDB', freq: '354 kHz', coord: '110132.73N 0770240.01E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'VN', name: 'JINDAL VIJAYANAGAR', type: 'NDB', freq: '217 kHz', coord: '151033.74N 0763743.77E', source: ENR41 },
  { ident: 'KDP', name: 'KADAPA', type: 'DVOR/DME', freq: '115.200 MHz', channel: '99X', coord: '143035.25N 0784619.75E', source: ENR41 },
  { ident: 'KKP', name: 'KANCHEEPURAM', type: 'DVOR/DME', freq: '115.400 MHz', channel: '101X', coord: '124704.01N 0794248.88E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'KL', name: 'KURNOOL', type: 'NDB', freq: '430 kHz', coord: '154252.63N 0780925.71E', source: ENR41 },
  { ident: 'MSR', name: 'MYSURU', type: 'DVOR/DME', freq: '113.700 MHz', channel: '84X', coord: '121346.46N 0763906.98E', source: ENR41 },
  { ident: 'OM', name: 'PUDUCHERRY', type: 'NDB', freq: '385 kHz', coord: '115801.52N 0794846.63E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'SL', name: 'SALEM', type: 'NDB', freq: '241 kHz', coord: '114657.75N 0780337.73E', source: ENR41 },
  { ident: 'SAI', name: 'SRI SATHYA SAI', type: 'NDB', freq: '241 kHz', coord: '140859.70N 0774704.60E', source: ENR41, checkedAgainst: [OA] },
  { ident: 'CLC', name: 'CALICUT', type: 'DVOR/DME', freq: '116.500 MHz', channel: '112X', coord: '110803.03N 0755723.68E', source: ENR41 },
  { ident: 'HBL', name: 'HUBBALLI', type: 'DVOR/DME', freq: '113.400 MHz', channel: '81X', coord: '152154.51N 0750547.72E', source: ENR41 },
  { ident: 'KNR', name: 'KANNUR', type: 'DVOR/DME', freq: '112.600 MHz', channel: '73X', coord: '115457.15N 0753201.88E', source: ENR41 },
  { ident: 'TTP', name: 'TIRUPATI', type: 'DVOR/DME', freq: '115.700 MHz', channel: '104X', coord: '133803.92N 0793347.18E', source: ENR41 },
];

const WAYPOINTS: Waypoint[] = [
  // Mumbai region (17-22 N, 71-76 E)
  { ident: 'AKTIV', coord: '201453N 0731530E', airways: ['A474', 'L301', 'Q2', 'W10S', 'W158', 'Z3'], usage: 'enroute', source: ENR44 },
  { ident: 'ANGUP', coord: '211944N 0741544E', airways: ['J19', 'W157', 'Z3'], usage: 'enroute', source: ENR44 },
  { ident: 'APANO', coord: '213502N 0725858E', airways: ['A347', 'G208', 'G451', 'W10N', 'W11', 'Z1'], usage: 'enroute', source: ENR44 },
  { ident: 'AVKOR', coord: '180204N 0735757E', airways: ['G208', 'W128', 'W56', 'W67'], usage: 'enroute', source: ENR44 },
  { ident: 'BEDOL', coord: '174539N 0735535E', airways: ['Q8', 'Z5'], usage: 'enroute', source: ENR44 },
  { ident: 'BEKUT', coord: '174321N 0731305E', airways: ['N571', 'Q13', 'Q9', 'W15', 'Z5'], usage: 'enroute', source: ENR44 },
  { ident: 'BETKU', coord: '202839N 0720058E', airways: ['L301', 'V47', 'V80', 'W61'], usage: 'enroute', source: ENR44 },
  { ident: 'BOFIN', coord: '204245N 0722732E', airways: ['R458', 'V47'], usage: 'enroute', source: ENR44 },
  { ident: 'BUDGO', coord: '205656N 0714206E', airways: ['W61'], usage: 'enroute', source: ENR44 },
  { ident: 'DADSU', coord: '173740N 0755603E', airways: ['J116', 'V105', 'V106'], usage: 'enroute', source: ENR44 },
  { ident: 'DOGAP', coord: '184833N 0732500E', airways: ['W28'], usage: 'enroute', source: ENR44 },
  { ident: 'DOSTO', coord: '211103N 0725743E', airways: ['G208', 'Q1', 'Z1'], usage: 'enroute', source: ENR44 },
  { ident: 'DOTVO', coord: '173004N 0753552E', airways: ['J93', 'V105'], usage: 'enroute', source: ENR44 },
  { ident: 'EMRAK', coord: '192514N 0735216E', airways: ['J41', 'Q20'], usage: 'enroute', source: ENR44 },
  { ident: 'ENTUG', coord: '171237N 0741532E', airways: ['J5', 'N571'], usage: 'enroute', source: ENR44 },
  { ident: 'ERVIS', coord: '170528N 0720314E', airways: ['A474', 'P574'], usage: 'enroute', source: ENR44 },
  { ident: 'EXOLU', coord: '201250N 0713410E', airways: ['B342', 'L505', 'M638', 'N519', 'W14'], usage: 'enroute', source: ENR44 },
  { ident: 'IPNIB', coord: '205628N 0722401E', airways: ['Q25', 'R458', 'V80', 'W144'], usage: 'enroute', source: ENR44 },
  { ident: 'ISRIS', coord: '204529N 0725647E', airways: ['G208', 'Q1', 'W10N', 'W11', 'Z1'], usage: 'enroute', source: ENR44 },
  { ident: 'KAKPO', coord: '194536N 0740057E', airways: ['W158', 'W159', 'Z4'], usage: 'enroute', source: ENR44 },
  { ident: 'KAMOL', coord: '193803N 0733957E', airways: ['L505'], usage: 'enroute', source: ENR44 },
  { ident: 'LUKTI', coord: '181430N 0744203E', airways: ['J28', 'J5', 'W28'], usage: 'enroute', source: ENR44 },
  { ident: 'MABTA', coord: '170829N 0732146E', airways: ['B211', 'Q13', 'R458', 'W15', 'W78'], usage: 'enroute', source: ENR44 },
  { ident: 'MABVI', coord: '191152N 0741052E', airways: ['J40', 'J41'], usage: 'enroute', source: ENR44 },
  { ident: 'MELAX', coord: '192955N 0753757E', airways: ['J2', 'J42', 'L505', 'Q27', 'Q29', 'W18', 'W218', 'W75'], usage: 'enroute', source: ENR44 },
  { ident: 'MEMOP', coord: '213700N 0711300E', airways: ['J85', 'W61', 'W74'], usage: 'enroute', source: ENR44 },
  { ident: 'MIDOK', coord: '194116N 0732820E', airways: ['J118', 'W134'], usage: 'enroute', source: ENR44 },
  { ident: 'MOLGO', coord: '180938N 0732306E', airways: ['Q8', 'W126'], usage: 'enroute', source: ENR44 },
  { ident: 'MUBKU', coord: '185502N 0732525E', airways: ['V108', 'W134'], usage: 'enroute', source: ENR44 },
  { ident: 'NOKIL', coord: '215547N 0714703E', airways: ['W161'], usage: 'enroute', source: ENR44 },
  { ident: 'NONEN', coord: '201745N 0752942E', airways: ['Q19', 'W75', 'W79'], usage: 'enroute', source: ENR44 },
  { ident: 'OPAKA', coord: '193621N 0743258E', airways: ['G450', 'L505', 'Q20', 'W18', 'W218'], usage: 'enroute', source: ENR44 },
  { ident: 'OSVIN', coord: '174200N 0741901E', airways: ['Z5'], usage: 'enroute', source: ENR44 },
  { ident: 'PAPMA', coord: '191400N 0743847E', airways: ['J65'], usage: 'enroute', source: ENR44 },
  { ident: 'PASBA', coord: '174511N 0754907E', airways: ['V106'], usage: 'enroute', source: ENR44 },
  { ident: 'PEGNU', coord: '210915N 0751209E', airways: ['W156', 'Z4'], usage: 'enroute', source: ENR44 },
  { ident: 'PUNOR', coord: '203939N 0744657E', airways: ['J19', 'Z11', 'Z4'], usage: 'enroute', source: ENR44 },
  { ident: 'SAKUN', coord: '193627N 0711149E', airways: ['V1', 'V2'], usage: 'enroute', source: ENR44 },
  { ident: 'SEKVI', coord: '193534N 0734103E', airways: ['W159', 'Z4'], usage: 'enroute', source: ENR44 },
  { ident: 'UBSAB', coord: '191358N 0750749E', airways: ['J2', 'J5'], usage: 'enroute', source: ENR44 },
  { ident: 'UPMAV', coord: '214328N 0754148E', airways: ['W156', 'W75', 'W79', 'Z4'], usage: 'enroute', source: ENR44 },
  { ident: 'VAVDU', coord: '172621N 0742128E', airways: ['J5', 'Q8'], usage: 'enroute', source: ENR44 },
  // Bengaluru region (11-16 N, 75-80 E)
  { ident: 'ADKAL', coord: '115054N 0781649E', airways: ['J15', 'J18', 'W114'], usage: 'enroute', source: ENR44 },
  { ident: 'AKNEX', coord: '110514N 0762815E', airways: ['W46'], usage: 'enroute', source: ENR44 },
  { ident: 'AKTIM', coord: '120340N 0773458E', airways: ['J14', 'V45', 'W118'], usage: 'enroute', source: ENR44 },
  { ident: 'ANIRO', coord: '140210N 0783630E', airways: ['B211', 'W121', 'W148', 'W47', 'W48'], usage: 'enroute', source: ENR44 },
  { ident: 'BIKNU', coord: '113004N 0754426E', airways: ['V86'], usage: 'enroute', source: ENR44 },
  { ident: 'BOPRI', coord: '153436N 0795653E', airways: ['V4'], usage: 'enroute', source: ENR44 },
  { ident: 'BUBVA', coord: '145049N 0763458E', airways: ['W48', 'W59'], usage: 'enroute', source: ENR44 },
  { ident: 'BUDPI', coord: '133545N 0764530E', airways: ['J95', 'W101W'], usage: 'enroute', source: ENR44 },
  { ident: 'BUTLA', coord: '125055N 0793002E', airways: ['J18', 'J96'], usage: 'enroute', source: ENR44 },
  { ident: 'DAGNI', coord: '141748N 0784925E', airways: ['V42', 'W47', 'W72'], usage: 'enroute', source: ENR44 },
  { ident: 'DOLKI', coord: '152421N 0770402E', airways: ['Q8', 'W59'], usage: 'enroute', source: ENR44 },
  { ident: 'DOPSU', coord: '125825N 0792130E', airways: ['Q9'], usage: 'enroute', source: ENR44 },
  { ident: 'DORAM', coord: '154304N 0772056E', airways: ['G208', 'N571', 'V17', 'W59', 'W98'], usage: 'enroute', source: ENR44 },
  { ident: 'ENGIL', coord: '113646N 0793139E', airways: ['W92', 'W93'], usage: 'enroute', source: ENR44 },
  { ident: 'EPKIK', coord: '152811N 0791153E', airways: ['V17', 'W153', 'W20'], usage: 'enroute', source: ENR44 },
  { ident: 'GOMIL', coord: '141305N 0765841E', airways: ['W88'], usage: 'enroute', source: ENR44 },
  { ident: 'GULAM', coord: '150819N 0755956E', airways: ['P574'], usage: 'enroute', source: ENR44 },
  { ident: 'GUNIM', coord: '140508N 0753209E', airways: ['N563', 'R458', 'R461', 'V61', 'W101W'], usage: 'enroute', source: ENR44 },
  { ident: 'IBETI', coord: '111750N 0772653E', airways: ['W114'], usage: 'enroute', source: ENR44 },
  { ident: 'IDSIB', coord: '144830N 0750955E', airways: ['R458', 'V61', 'W101E'], usage: 'enroute', source: ENR44 },
  { ident: 'IGMAR', coord: '154318N 0755956E', airways: ['B211'], usage: 'enroute', source: ENR44 },
  { ident: 'IGNOR', coord: '121359N 0751832E', airways: ['V86'], usage: 'enroute', source: ENR44 },
  { ident: 'IKABU', coord: '121438N 0754041E', airways: ['V89'], usage: 'enroute', source: ENR44 },
  { ident: 'IRSAD', coord: '120351N 0750000E', airways: ['V87'], usage: 'enroute', source: ENR44 },
  { ident: 'KAMGU', coord: '145831N 0792512E', airways: ['Q24', 'V16', 'W148', 'W20', 'W47', 'W96'], usage: 'enroute', source: ENR44 },
  { ident: 'KIKUR', coord: '155855N 0791032E', airways: ['Q24'], usage: 'enroute', source: ENR44 },
  { ident: 'LATID', coord: '142835N 0775656E', airways: ['Q22', 'W121', 'W48', 'W57', 'W71'], usage: 'enroute', source: ENR44 },
  { ident: 'LAXIK', coord: '123009N 0792713E', airways: ['W115'], usage: 'enroute', source: ENR44 },
  { ident: 'LEKAP', coord: '120505N 0793555E', airways: ['N563', 'T5'], usage: 'enroute', source: ENR44 },
  { ident: 'LENBO', coord: '112634N 0770814E', airways: ['W43'], usage: 'enroute', source: ENR44 },
  { ident: 'LUMBU', coord: '130106N 0753026E', airways: ['Q13', 'V88'], usage: 'enroute', source: ENR44 },
  { ident: 'LUNTA', coord: '112300N 0761928E', airways: ['Q13', 'V34'], usage: 'enroute', source: ENR44 },
  { ident: 'MEVOP', coord: '111741N 0775153E', airways: ['W115'], usage: 'enroute', source: ENR44 },
  { ident: 'MOLVI', coord: '144054N 0782603E', airways: ['V42', 'W153'], usage: 'enroute', source: ENR44 },
  { ident: 'MOTRI', coord: '140204N 0775223E', airways: ['Q22', 'Q9'], usage: 'enroute', source: ENR44 },
  { ident: 'MUDIT', coord: '115111N 0760546E', airways: ['Q13', 'V33', 'V35', 'V88'], usage: 'enroute', source: ENR44 },
  { ident: 'NOPES', coord: '123256N 0792100E', airways: ['W114'], usage: 'enroute', source: ENR44 },
  { ident: 'NUVTI', coord: '113105N 0783355E', airways: ['J13'], usage: 'enroute', source: ENR44 },
  { ident: 'OPAMO', coord: '143535N 0770526E', airways: ['P574', 'Q9', 'W121', 'W48', 'W56'], usage: 'enroute', source: ENR44 },
  { ident: 'PADBI', coord: '151356N 0782130E', airways: ['Q21'], usage: 'enroute', source: ENR44 },
  { ident: 'PAMLU', coord: '121052N 0762852E', airways: ['R461', 'V87'], usage: 'enroute', source: ENR44 },
  { ident: 'PEGTA', coord: '154001N 0762242E', airways: ['W163', 'W56'], usage: 'enroute', source: ENR44 },
  { ident: 'PEXEG', coord: '130415N 0760230E', airways: ['J44', 'L875', 'R461', 'T5', 'V61', 'V89', 'W81'], usage: 'enroute', source: ENR44 },
  { ident: 'POMUT', coord: '114010N 0753546E', airways: ['Q12'], usage: 'enroute', source: ENR44 },
  { ident: 'PUKIR', coord: '151730N 0754216E', airways: ['V61', 'W48'], usage: 'enroute', source: ENR44 },
  { ident: 'RIKBU', coord: '150957N 0762134E', airways: ['Q9'], usage: 'enroute', source: ENR44 },
  { ident: 'RITNU', coord: '144903N 0781731E', airways: ['Q21', 'W71'], usage: 'enroute', source: ENR44 },
  { ident: 'SAPUM', coord: '113804N 0775719E', airways: ['V45', 'W114'], usage: 'enroute', source: ENR44 },
  { ident: 'SATBI', coord: '112422N 0771430E', airways: ['W118'], usage: 'enroute', source: ENR44 },
  { ident: 'SUSIK', coord: '142405N 0760956E', airways: ['W101E', 'W121', 'W59', 'W78'], usage: 'enroute', source: ENR44 },
  { ident: 'TAPAS', coord: '111804N 0792357E', airways: ['V5', 'V7'], usage: 'enroute', source: ENR44 },
  { ident: 'TEGUT', coord: '113510N 0791454E', airways: ['R457'], usage: 'enroute', source: ENR44 },
  { ident: 'TEKID', coord: '135135N 0753704E', airways: ['V61', 'W121'], usage: 'enroute', source: ENR44 },
  { ident: 'TELUV', coord: '140942N 0781113E', airways: ['Q21', 'W153'], usage: 'enroute', source: ENR44 },
  { ident: 'TULNA', coord: '125806N 0790543E', airways: ['W116'], usage: 'enroute', source: ENR44 },
  { ident: 'TURVU', coord: '135545N 0764704E', airways: ['J95', 'W101E'], usage: 'enroute', source: ENR44 },
  { ident: 'UGABA', coord: '120859N 0771729E', airways: ['W43'], usage: 'enroute', source: ENR44 },
  { ident: 'UGRIX', coord: '125659N 0774052E', airways: ['J96', 'N563'], usage: 'enroute', source: ENR44 },
  { ident: 'VABDI', coord: '150551N 0783802E', airways: ['G208', 'V16', 'V43', 'W153', 'W71'], usage: 'enroute', source: ENR44 },
  { ident: 'VAGPU', coord: '154136N 0764113E', airways: ['Q8'], usage: 'enroute', source: ENR44 },
  { ident: 'VEKTU', coord: '125424N 0790406E', airways: ['J96'], usage: 'enroute', source: ENR44 },
  { ident: 'VEMBO', coord: '133530N 0785000E', airways: ['W141', 'W48'], usage: 'enroute', source: ENR44 },
  { ident: 'VEMDI', coord: '111722N 0781521E', airways: ['J13', 'J15'], usage: 'enroute', source: ENR44 },
  { ident: 'VINEP', coord: '141642N 0781426E', airways: ['B211', 'V43', 'W121', 'W153', 'W48', 'W72'], usage: 'enroute', source: ENR44 },
  { ident: 'VIRAM', coord: '152134N 0780555E', airways: ['G208', 'N571', 'Q22', 'W57'], usage: 'enroute', source: ENR44 },
  { ident: 'XIVIL', coord: '131740N 0785504E', airways: ['W117', 'W142', 'W48'], usage: 'enroute', source: ENR44 },
];

export const INDIA: NavDataset = {
  country: 'IN',
  firs: ['VABF', 'VECF', 'VIDF', 'VOMF'],
  sources: SOURCES,
  coverage: COVERAGE,
  navaids: NAVAIDS,
  waypoints: WAYPOINTS,
  procedures: [],
  pendingProcedures: [
    { airport: 'VABB', reason: 'SID and STAR charts (AIP India AD 2.24 VABB) are published as PDF charts and not transcribed yet' },
    { airport: 'VOBL', reason: 'SID and STAR charts (AIP India AD 2.24 VOBL) are published as PDF charts and not transcribed yet' },
  ],
};
