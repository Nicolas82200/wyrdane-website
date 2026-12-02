// Régénère src/data/cardTranslations.json à partir de translations/game.csv
// de card-game (table FR -> EN, voir le commentaire d'en-tête de
// src/i18n/cardText.ts). Usage :
//   node scripts/generate-card-translations.mjs [chemin-vers-card-game]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { hiddenCardTexts } from "./hidden-cards.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cardGameDir = process.argv[2] ?? "E:/card-game";
const csvPath = path.join(cardGameDir, "translations", "game.csv");
const outPath = path.join(__dirname, "..", "src", "data", "cardTranslations.json");

function parseCsv(text) {
	// Parseur CSV minimal mais correct pour le format produit par Godot :
	// virgule comme séparateur, champs entre guillemets doubles pouvant
	// contenir virgules/retours à la ligne, "" pour un guillemet littéral.
	const rows = [];
	let row = [];
	let field = "";
	let inQuotes = false;
	let i = 0;
	if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
	while (i < text.length) {
		const c = text[i];
		if (inQuotes) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i += 2;
					continue;
				}
				inQuotes = false;
				i++;
				continue;
			}
			field += c;
			i++;
			continue;
		}
		if (c === '"') {
			inQuotes = true;
			i++;
			continue;
		}
		if (c === ",") {
			row.push(field);
			field = "";
			i++;
			continue;
		}
		if (c === "\r") {
			i++;
			continue;
		}
		if (c === "\n") {
			row.push(field);
			field = "";
			rows.push(row);
			row = [];
			i++;
			continue;
		}
		field += c;
		i++;
	}
	if (field.length > 0 || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return rows;
}

const text = fs.readFileSync(csvPath, "utf8");
const rows = parseCsv(text).filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
const header = rows[0];
const frIdx = header.indexOf("fr");
const enIdx = header.indexOf("en");
if (frIdx === -1 || enIdx === -1) {
	throw new Error(`Colonnes fr/en introuvables dans l'en-tête : ${header.join(",")}`);
}

// Les champs multi-lignes du CSV Godot stockent un saut de ligne comme la
// séquence littérale backslash+n (deux caractères) plutôt qu'un vrai retour
// à la ligne ; Godot la dé-échappe à l'import du CSV en .translation, donc
// le texte réellement affiché en jeu contient un vrai saut de ligne — on
// reproduit cette conversion ici pour que la table corresponde à ce que
// les autres fichiers du site (ex. src/data/keywords.ts, tapés à la main
// avec de vrais retours à la ligne JS) utilisent comme clé de lookup.
function unescapeNewlines(value) {
	// Un champ CSV entre guillemets peut aussi contenir un vrai saut de
	// ligne CRLF (pas l'échappement \n ci-dessus) si la source l'a écrit
	// tel quel plutôt que de l'échapper — sans cette normalisation, la clé
	// gardait le \r, ne correspondant alors plus jamais au texte réel
	// (LF uniquement) renvoyé par le backend, et toute description
	// multi-lignes restait non traduite en anglais sur le site.
	return value.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
}

// Les textes d'une race réservée à une extension à venir ne doivent pas
// laisser de trace ici : ce fichier part dans le bundle du site, donc il se lit
// même si aucune carte ne l'affiche. Trois filtres, parce que le CSV mélange
// deux formes de lignes et que chacune fuit à sa façon :
//
//  1. ligne de CARTE (la clé EST le texte français) dont le texte appartient à
//     une carte masquée — cas direct, voir hidden-cards.mjs ;
//  2. ligne de carte dont le texte ne correspond à AUCUNE carte publiée : clé
//     morte, laissée par une réécriture de texte. Le jeu en traîne pour toutes
//     les races, et les versions intermédiaires des cartes Artefact passaient
//     par là, hors de portée du filtre 1 puisqu'aucun `.tres` ne les porte
//     plus. Les noms des decks de départ, eux, ne viennent pas du CSV mais de
//     EXTRA_TRANSLATIONS côté site (voir src/i18n/cardText.ts) ;
//  3. ligne à clé SYMBOLIQUE (RACE_*, EVOLVING_*...) propre aux mécaniques de
//     la race masquée : son libellé est vivant dans le jeu, il n'a simplement
//     rien à faire sur le site tant que la race n'est pas annoncée.
const keyIdx = header.indexOf("keys"); // le BOM est déjà retiré par parseCsv
const hidden = hiddenCardTexts(cardGameDir);
// Normalisés avec la fonction ci-dessus, comme les clés du CSV : un .tres
// écrit un saut de ligne échappé, le CSV peut porter le vrai caractère.
const hiddenTexts = new Set([...hidden.texts].map(unescapeNewlines));

// Clés symboliques des mécaniques de la race masquée. Préfixes : la famille
// complète suit (TRIG_<X>_NAME et _DESC, EVO_<carte>_<ressource>...).
const HIDDEN_KEY_PREFIXES = ["RACE_ARTIFACT", "EVOLVING_", "TRIG_ONRESOURCEPLAYED_", "EVO_"];

// Textes réellement publiés : les trois champs de texte de chaque carte, mais
// aussi leurs libellés d'énumération (race, type, rareté, rangée) et leurs
// mots-clés, que le site affiche en les passant par cette même table.
// gameCards.json/devAllCards.json viennent d'être réécrits par
// generate-game-cards.mjs, lancé juste avant par tools/publish_cards.mjs.
const publishedCards = JSON.parse(
	fs.readFileSync(path.join(__dirname, "..", "src", "data", "devAllCards.json"), "utf8"),
);
const publishedTexts = new Set();
for (const card of publishedCards) {
	for (const value of [
		card.name,
		card.effect,
		card.flavor,
		card.race,
		card.card_type,
		card.rarity,
		card.lane,
		...(card.keywords ?? []),
		...(card.triggers ?? []),
	]) {
		if (value) publishedTexts.add(unescapeNewlines(value));
	}
}

// Filet de sécurité du filtre 2 : un texte français que le site écrit
// lui-même (libellés de la page d'accueil, textes de mots-clés recopiés à la
// main dans src/i18n/) est affichable même sans carte publiée, donc sa
// traduction reste. Sans ce filet, la réécriture d'un texte côté jeu faisait
// disparaître la traduction de l'ancienne formulation que le site affiche
// encore — exactement le genre de désynchronisation silencieuse que ces
// copies statiques provoquent déjà.
const siteSources = (() => {
	let out = "";
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const child = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== "data") walk(child);
			} else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
				out += fs.readFileSync(child, "utf8");
			}
		}
	};
	walk(path.join(__dirname, "..", "src"));
	return out;
})();

const table = {};
const skipped = { hidden: 0, dead: 0, mechanic: 0 };
for (const row of rows.slice(1)) {
	const fr = row[frIdx];
	const en = row[enIdx];
	if (!fr || !en) continue;
	const key = keyIdx === -1 ? fr : row[keyIdx];
	const text = unescapeNewlines(fr);

	if (HIDDEN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
		skipped.mechanic++;
		continue;
	}
	// Une ligne de carte a le texte français pour clé ; une ligne d'interface a
	// une clé symbolique, et reste publiée telle quelle.
	const isCardRow = unescapeNewlines(key) === text;
	if (isCardRow && hiddenTexts.has(text)) {
		skipped.hidden++;
		continue;
	}
	if (isCardRow && !publishedTexts.has(text) && !siteSources.includes(text)) {
		skipped.dead++;
		continue;
	}
	table[text] = unescapeNewlines(en);
}

const sorted = Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(outPath, JSON.stringify(sorted, null, "\t") + "\n", "utf8");
const dropped = skipped.hidden + skipped.dead + skipped.mechanic;
console.log(
	`Écrit ${Object.keys(sorted).length} entrées dans ${outPath}` +
		(dropped > 0
			? ` (${dropped} écartées : ${skipped.hidden} carte masquée,` +
				` ${skipped.mechanic} mécanique masquée, ${skipped.dead} clé morte` +
				` — voir hidden-cards.mjs)`
			: ""),
);
