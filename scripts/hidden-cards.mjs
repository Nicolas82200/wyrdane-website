// Races écrites et jouables côté jeu mais réservées à une extension à venir :
// rien d'elles ne doit partir sur le site public, ni comme carte
// (gameCards.json/devAllCards.json → carrousels de la page d'accueil, page
// DevCards) ni comme texte (cardTranslations.json, qui part dans le bundle et
// reste donc lisible même si aucune carte ne l'affiche).
//
// Le jour où la race est annoncée, retirer son dossier de cette liste et
// relancer `node tools/publish_cards.mjs` côté card-game : c'est le seul
// endroit à changer ici. Le backend, lui, garde ces cartes — le jeu en a
// besoin pour la collection et la validation de deck — donc le deck builder
// du site, qui lit /api/cards, filtre de son côté (src/pages/DeckBuilder.tsx).
import fs from "node:fs";
import path from "node:path";

// Nom du dossier sous resources/cards/ du jeu, en minuscules.
export const HIDDEN_CARD_DIRS = ["artifact"];

const FIELDS = ["card_name", "description", "flavour_text"];

export function isHiddenCardPath(filePath) {
	return HIDDEN_CARD_DIRS.includes(path.basename(path.dirname(filePath)).toLowerCase());
}

function resourceBlock(text) {
	const i = text.indexOf("[resource]");
	return i === -1 ? text : text.slice(i);
}

// Valeurs d'un champ texte d'un .tres, lues sur le fichier entier et non ligne
// par ligne : Godot écrit parfois un vrai saut de ligne dans la chaîne au lieu
// de l'échapper, donc un découpage par ligne rate en silence les descriptions
// longues — et c'est justement celles-là qui décrivent le mieux une mécanique
// qu'on ne veut pas publier (le Colosse des Quatre Strates y est passé).
function fieldValues(text, field) {
	const values = [];
	let from = 0;
	for (;;) {
		const at = text.indexOf(field, from);
		if (at === -1) return values;
		from = at + field.length;
		if (at !== 0 && text[at - 1] !== "\n") continue;
		const rest = text.slice(from).replace(/^[ \t]*/, "");
		if (!rest.startsWith("=")) continue;
		const value = rest.slice(1).replace(/^[ \t]*/, "");
		if (!value.startsWith('"')) continue;
		let i = 1;
		let out = "";
		while (i < value.length) {
			if (value[i] === "\\" && i + 1 < value.length) {
				out += value.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (value[i] === '"') break;
			out += value[i];
			i += 1;
		}
		values.push(out);
		from = at + field.length + i;
	}
}

// Textes et clés de traduction qui n'appartiennent QU'aux cartes masquées.
// Les textes sortent TELS QUELS, encore échappés comme le .tres les écrit :
// c'est à l'appelant de les normaliser avec la même fonction que la source à
// laquelle il les compare (voir generate-card-translations.mjs), sinon une
// description multi-lignes ne se reconnaît pas d'un fichier à l'autre.
// La soustraction finale n'est pas une précaution théorique : « REMPART » est
// la description entière d'une carte Artefact ET celle d'une carte
// Abomination, et l'exclure aveuglément laissait cette dernière non traduite
// en anglais sur le site, sans que rien ne le signale.
export function hiddenCardTexts(cardGameDir) {
	const cardsDir = path.join(cardGameDir, "resources", "cards");
	const hidden = new Set();
	const visible = new Set();
	const keys = new Set();

	for (const dir of fs.readdirSync(cardsDir, { withFileTypes: true })) {
		if (!dir.isDirectory()) continue;
		const isHidden = HIDDEN_CARD_DIRS.includes(dir.name.toLowerCase());
		for (const file of fs.readdirSync(path.join(cardsDir, dir.name))) {
			if (!file.endsWith(".tres")) continue;
			const text = fs.readFileSync(path.join(cardsDir, dir.name, file), "utf8");
			const block = resourceBlock(text);
			for (const field of FIELDS) {
				for (const value of fieldValues(block, field)) {
					(isHidden ? hidden : visible).add(value);
				}
			}
			// condition_label : clé de traduction d'une ligne « Évolutif ».
			// Elle vit dans un sub_resource CardEffect, pas dans le bloc
			// [resource], d'où la lecture du fichier entier ici.
			if (!isHidden) continue;
			for (const key of fieldValues(text, "condition_label")) keys.add(key);
		}
	}

	for (const value of visible) hidden.delete(value);
	return { texts: hidden, keys };
}
