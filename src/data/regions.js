// ICPC regions mapped to Codeforces profile country names.
// Uses the eight ICPC regions: Africa & Arab (ACPC), Asia East, Asia Pacific, Asia West,
// Europe, Latin America, North America, and Northern Eurasia.
// Five uninhabited Codeforces territories belong to no ICPC region and are left unmapped:
// Antarctica, British Indian Ocean Territory, Heard Island and McDonald Islands,
// South Georgia and the South Sandwich Islands, and United States Minor Outlying Islands.
self.CFCS_ICPC_REGIONS = [
  {
    id: "ACPC",
    name: "Africa & Arab",
    short: "ACPC",
    label: "Africa & Arab (ACPC)",
    title: "ICPC Africa & Arab (ACPC)",
    description: "Arab countries and all African countries.",
    countries: [
      "Algeria", "Angola", "Bahrain", "Burkina Faso",
      "Cabo Verde", "Cameroon", "Central African Republic", "Chad",
      "Comoros", "Djibouti", "Egypt", "Eritrea",
      "Ethiopia", "Ghana", "Iraq", "Ivory Coast",
      "Jordan", "Kenya", "Kuwait", "Lebanon",
      "Lesotho", "Libya", "Madagascar", "Malawi",
      "Mauritania", "Mauritius", "Morocco", "Niger",
      "Nigeria", "Oman", "Palestinian Territory", "Qatar",
      "Reunion", "Rwanda", "Saudi Arabia", "Senegal",
      "Seychelles", "Somalia", "South Africa", "South Sudan",
      "Sudan", "Syria", "Tunisia", "Uganda",
      "United Arab Emirates", "Western Sahara", "Yemen", "Zambia",
      "Zimbabwe",
    ]
  },
  {
    id: "ASIA_EAST",
    name: "Asia East",
    short: "Asia East",
    label: "Asia East",
    title: "ICPC Asia East",
    description: "Mainland China, Hong Kong, Macao, Mongolia, and North Korea.",
    countries: [
      "China", "Hong Kong", "Macao", "Mongolia",
      "North Korea",
    ]
  },
  {
    id: "ASIA_PACIFIC",
    name: "Asia Pacific",
    short: "Asia Pacific",
    label: "Asia Pacific",
    title: "ICPC Asia Pacific",
    description: "East Asia, Southeast Asia, and Oceania (e.g. Japan, South Korea, Taiwan, Australia).",
    countries: [
      "American Samoa", "Australia", "Cambodia", "Christmas Island",
      "Cocos Islands", "Cook Islands", "Fiji", "French Polynesia",
      "Guam", "Indonesia", "Japan", "Kiribati",
      "Laos", "Malaysia", "Marshall Islands", "Myanmar",
      "New Caledonia", "New Zealand", "Niue", "Norfolk Island",
      "Palau", "Papua New Guinea", "Philippines", "Samoa",
      "Singapore", "South Korea", "Taiwan", "Thailand",
      "Timor Leste", "Tonga", "Tuvalu", "Vanuatu",
      "Vietnam", "Wallis and Futuna",
    ]
  },
  {
    id: "ASIA_WEST",
    name: "Asia West",
    short: "Asia West",
    label: "Asia West",
    title: "ICPC Asia West",
    description: "South and West Asia (e.g. India, Bangladesh, Pakistan, Iran, Sri Lanka, Nepal).",
    countries: [
      "Afghanistan", "Bangladesh", "Bhutan", "India",
      "Iran", "Nepal", "Pakistan", "Sri Lanka",
    ]
  },
  {
    id: "EUROPE",
    name: "Europe",
    short: "Europe",
    label: "Europe",
    title: "ICPC Europe",
    description: "ICPC Europe (CERC, NWERC, SEERC, SWERC), including Turkey and Cyprus.",
    countries: [
      "Albania", "Andorra", "Austria", "Belgium",
      "Bosnia and Herzegovina", "Bulgaria", "Croatia", "Cyprus",
      "Czechia", "Denmark", "Estonia", "Faroe Islands",
      "Finland", "France", "Germany", "Gibraltar",
      "Greece", "Guernsey", "Hungary", "Iceland",
      "Ireland", "Isle of Man", "Israel", "Italy",
      "Jersey", "Kosovo", "Latvia", "Liechtenstein",
      "Lithuania", "Luxembourg", "Malta", "Moldova",
      "Monaco", "Montenegro", "Netherlands", "North Macedonia",
      "Norway", "Poland", "Portugal", "Romania",
      "San Marino", "Serbia", "Serbia and Montenegro", "Slovakia",
      "Slovenia", "Spain", "Sweden", "Switzerland",
      "Turkey", "Ukraine", "United Kingdom", "Vatican",
    ]
  },
  {
    id: "LATIN_AMERICA",
    name: "Latin America",
    short: "Latin America",
    label: "Latin America",
    title: "ICPC Latin America",
    description: "Mexico, Central America, the Caribbean, and South America.",
    countries: [
      "Antigua and Barbuda", "Argentina", "Barbados", "Belize",
      "Bolivia", "Brazil", "Cayman Islands", "Chile",
      "Colombia", "Costa Rica", "Cuba", "Curacao",
      "Dominica", "Dominican Republic", "Ecuador", "El Salvador",
      "Grenada", "Guatemala", "Haiti", "Honduras",
      "Jamaica", "Martinique", "Mexico", "Montserrat",
      "Netherlands Antilles", "Panama", "Paraguay", "Peru",
      "Saint Lucia", "Saint Martin", "Saint Vincent and the Grenadines", "Sint Maarten",
      "Suriname", "Trinidad and Tobago", "Turks and Caicos Islands", "U.S. Virgin Islands",
      "Uruguay", "Venezuela",
    ]
  },
  {
    id: "NORTH_AMERICA",
    name: "North America",
    short: "North America",
    label: "North America",
    title: "ICPC North America",
    description: "United States, Canada, and nearby North Atlantic territories.",
    countries: [
      "Bermuda", "Canada", "Greenland", "Saint Pierre and Miquelon",
      "United States",
    ]
  },
  {
    id: "NORTHERN_EURASIA",
    name: "Northern Eurasia",
    short: "Northern Eurasia",
    label: "Northern Eurasia",
    title: "ICPC Northern Eurasia",
    description: "Armenia, Azerbaijan, Belarus, Georgia, Kazakhstan, Kyrgyzstan, Russia, Tajikistan, Turkmenistan, and Uzbekistan.",
    countries: [
      "Armenia", "Azerbaijan", "Belarus", "Georgia",
      "Kazakhstan", "Kyrgyzstan", "Russia", "Tajikistan",
      "Turkmenistan", "Uzbekistan",
    ]
  }
];

(function () {
  "use strict";

  const regions = self.CFCS_ICPC_REGIONS || [];
  const byId = new Map();
  const lookup = new Map();
  const countryToRegion = new Map();

  function normalizeKey(value) {
    return String(value == null ? "" : value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  for (const region of regions) {
    byId.set(region.id, region);
    region.countrySet = new Set(region.countries.map((country) => country.toLowerCase()));
    for (const key of [region.id, region.name, region.short, region.label, region.title]) {
      const normalized = normalizeKey(key);
      if (normalized) lookup.set(normalized, region.id);
    }
    for (const country of region.countries) countryToRegion.set(country, region.id);
  }

  // Friendly aliases accepted in ?region= share links.
  const aliases = {
    africaarab: "ACPC",
    africaandarab: "ACPC",
    africandarab: "ACPC",
    arabandafrica: "ACPC",
    arabafrica: "ACPC",
    africaarabcpc: "ACPC",
    asiaeast: "ASIA_EAST",
    asiapacific: "ASIA_PACIFIC",
    asiawest: "ASIA_WEST",
    latinamerica: "LATIN_AMERICA",
    northamerica: "NORTH_AMERICA",
    northerneurasia: "NORTHERN_EURASIA"
  };
  for (const key of Object.keys(aliases)) lookup.set(key, aliases[key]);

  function canonicalId(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return "";
    if (byId.has(raw)) return raw;
    return lookup.get(normalizeKey(raw)) || "";
  }

  self.CFCSRegionLib = Object.freeze({
    list: regions,
    canonicalId,
    get(value) {
      const id = canonicalId(value);
      return id ? byId.get(id) : null;
    },
    regionForCountry(country) {
      return countryToRegion.get(String(country == null ? "" : country).trim()) || "";
    }
  });
})();
