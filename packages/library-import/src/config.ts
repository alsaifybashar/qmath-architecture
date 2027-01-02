import type { Book } from './schema.js';

/** Why a picture that the author did not draw may be shown, or why it is left out. */
export interface Picture {
  reason: string;
  removed?: true;
  /** Shown beside a picture that somebody else made. `note` says what was changed and under which licence it stands. */
  credit?: { title: string; url: string; creator: string; licence: { name: string; url: string }; note: string };
}

/** The author's own pictures: the page names no one else, and the licence of the book covers them. */
const OWN: Picture = { reason: 'A photograph of the author or made from it; the page names no one else, where it does for the pictures of others.' };

/** A snapshot of an applet that is not the book's. Its page no longer opens without a login, so no licence could be read. */
const APPLET: Picture = { removed: true, reason: 'A screenshot of Marc Renault’s GeoGebra applet; no licence could be read.' };

export interface Config extends Omit<Book, 'chapters' | 'source'> {
  source: Omit<Book['source'], 'fetchedAt'>;
  /** Pages that are not sections: one with the contents beside it, and the index. */
  contents: string;
  index: string;
  /** Width in CSS pixels of the text on the author's page. */
  column: number;
  /** Every picture that is not a drawing of the author, by its path on his site. `convert` stops at one that is not here. */
  pictures: Record<string, Picture>;
  /** Drawings of the author whose colours are data, and why. They stay as they are, in the dark theme too: library.css names them. */
  dataColours: Record<string, string>;
  /** Words of the author's index that he mistyped, and how the search has them, so that a student who spells them right finds them. */
  indexWords: Record<string, string>;
  /** http addresses in the text that were tried by hand and also answer with https. */
  https: string[];
  /** The author's source, for `verify`. */
  /** `made`: the author publishes no XML. His own script makes it, and the file is put into `.cache/{id}/source/` by hand (README). */
  /** `projectsApart`: the author numbers activities in a row of their own. */
  xml: { root: string; components: string[]; made?: true; projectsApart?: true };
  /** A trial of these chapters only: written to `.cache/`, never shown to students, and a link out of them goes to the author's page. */
  trial?: { chapters: string[] };
  /** Paths of drawings of the author that need no entry in `pictures`. Without it, those of PreTeXt. */
  drawings?: RegExp;
  /** The drawings keep the author's colours: our look has no colours for them yet. library.css names the book. */
  authorColours?: true;
  /** A drawing of more bytes is stored as a picture of its points, or the book would pass its limit: shaded solids are made of thousands of pieces. */
  rasterAbove?: number;
}

/** An SVG image that is not the author's drawing, or whose colours are data. */
export const keepsColours = (config: Pick<Config, 'pictures' | 'dataColours' | 'authorColours'>, name: string): boolean =>
  config.authorColours === true ||
  name in config.dataColours || Object.keys(config.pictures).some((path) => path.endsWith(`/${name}`));

export const CONFIGS: Record<string, Config> = {
  'austin-linear-algebra': {
    id: 'austin-linear-algebra',
    // The date on the author's title page.
    edition: '2026-12-28',
    lang: 'en',
    title: 'Understanding Linear Algebra',
    authors: ['David Austin'],
    subject: 'linear-algebra',
    licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    source: {
      url: 'https://understandinglinearalgebra.org/',
      repository: 'https://github.com/davidaustinm/ula',
      commit: '3309ee6c3d8769b9f1a0508738b0608211c2241e',
    },
    contents: 'frontmatter',
    index: 'backmatter-3',
    column: 600,
    // Rows with fractions touch in KaTeX without it.
    macros: { '\\arraystretch': '1.3' },
    pictures: {
      'external/images/license.svg': { reason: 'The button of Creative Commons, unchanged, beside the licence it stands for.' },
      'external/images/spring-canyon-cropped.jpg': OWN,
      'external/images/spring-canyon-edges.jpg': OWN,
      'external/images/spring-canyon-luminance.jpg': OWN,
      'external/images/spring-canyon-blue-chrominance.jpg': OWN,
      'external/images/spring-canyon-red-chrominance.jpg': OWN,
      'external/images/spring-canyon-low.jpg': OWN,
      'external/images/jpeg-block.jpg': OWN,
      'external/images/jpeg-block-zoom.jpg': OWN,
      'external/images/char-bind.jpg': { removed: true, reason: '© Disney/Pixar; no licence.' },
      'external/images/char-mvt.jpg': { removed: true, reason: '© Disney/Pixar; no licence.' },
      'external/images/chutes.jpg': { removed: true, reason: 'The board of a game that is sold; no credit and no licence.' },
      'external/images/quality.jpg': { removed: true, reason: 'A window of the program GIMP (GPL); no credit and no licence on the page.' },
      'external/images/lter_penguins.png': {
        removed: true,
        reason: 'By Allison Horst. The README of palmerpenguins gives CC0 to the data; for the artwork it only invites use "when you use or teach with palmerpenguins".',
      },
      'external/images/culmen_depth.png': { removed: true, reason: 'As lter_penguins.png.' },
      'external/images/Iris_versicolor.jpg': {
        reason: 'Wikimedia Commons: the photographer offers it under the GFDL, CC BY-SA 3.0 and CC BY-SA 2.5. Read on 2027-01-01.',
        credit: {
          title: 'Iris versicolor 3',
          url: 'https://commons.wikimedia.org/wiki/File:Iris_versicolor_3.jpg',
          creator: 'Danielle Langlois',
          licence: { name: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
          note: 'made smaller. This picture is not under the licence of the book.',
        },
      },
    },
    dataColours: {
      'pf-jpeg-orig-block.svg': 'The pixels of a photograph in their own colours.',
      'pf-jpeg-orig-block-2.svg': 'As pf-jpeg-orig-block.svg.',
      'pf-jpeg-block-luminance.svg': 'The brightness of the same pixels, which the text calls gray.',
      'pf-edges-grayscale.svg': 'Each point has the gray of its pixel: the dark ones are low.',
    },
    indexWords: { 'Moore-Penrose psuedoinverse': 'Moore-Penrose pseudoinverse', 'othonormal set': 'orthonormal set' },
    https: ['http://activecalculus.org', 'http://timbaumann.info/', 'http://gvsu.edu/s/', 'http://creativecommons.org/licenses/'],
    xml: { root: 'src/ula.xml', components: ['production'] },
    changes: [
      {
        en: 'The look, the menus and the search are those of Formla.',
        sv: 'Utseendet, menyerna och sökningen är Formlas.',
      },
      {
        en: 'The author’s drawings have the colours of Formla, paler grids in the background, mostly softer and thinner axes, and some thicker arrows, with larger heads at their ends; in the dark theme light and dark change places. Shapes, places, labels and numbers are the author’s. Photographs, drawings that show the colours of a photograph, and the Creative Commons button are unchanged.',
        sv: 'Författarens teckningar har Formlas färger, ljusare rutnät i bakgrunden, oftast mjukare och tunnare axlar och en del tjockare pilar, med större spetsar i ändarna; i det mörka temat byter ljust och mörkt plats. Former, lägen, beteckningar och tal är författarens. Fotografier, teckningar som visar färgerna i ett fotografi och Creative Commons-knappen är oförändrade.',
      },
      {
        en: 'The author’s interactive figures are links to the author’s page; caption, description and instructions are kept. Formla has added interactive figures of its own, each with a label that says so.',
        sv: 'Författarens interaktiva figurer är länkar till författarens sida; bildtext, beskrivning och instruktioner är kvar. Formla har lagt till egna interaktiva figurer, var och en med en etikett som säger det.',
      },
      {
        en: 'Sage cells are shown as code that cannot be run here. In the place of a cell that is empty on the author’s page, for the reader’s own code, is a link to that cell.',
        sv: 'Sage-celler visas som kod som inte kan köras här. Där en cell är tom på författarens sida, för läsarens egen kod, finns en länk till den cellen.',
      },
      {
        en: 'The title page, the lists of contents of the chapters, the note about the authoring tool and the index page are left out. The index terms are in the search, where two typing errors are corrected: “orthonormal set” and “Moore-Penrose pseudoinverse”.',
        sv: 'Titelsidan, kapitlens innehållslistor, noten om författarverktyget och registersidan är utelämnade. Registrets ord finns i sökningen, där två skrivfel är rättade: ”orthonormal set” och ”Moore-Penrose pseudoinverse”.',
      },
      {
        en: 'A paragraph that contains lists or formulas on their own line is divided into several paragraphs, and the footnote stands below its paragraph.',
        sv: 'Ett stycke som innehåller listor eller formler på egen rad är delat i flera stycken, och fotnoten står under sitt stycke.',
      },
      {
        en: 'Lists marked (a) or “1..” by the author are marked a. or 1. here.',
        sv: 'Listor som författaren märker (a) eller ”1..” märks här a. eller 1.',
      },
      {
        en: 'A link to a chapter opens its first section, and links to other sites use https.',
        sv: 'En länk till ett kapitel öppnar kapitlets första avsnitt, och länkar till andra webbplatser använder https.',
      },
      {
        en: 'The tool for exploring figures by keyboard is left out, with its instructions. Its one-line summary is used as the text alternative of each drawing. The headings “Description of the figure” and “Instructions” are ours or shortened.',
        sv: 'Verktyget för att utforska figurer med tangentbordet är utelämnat, med sina instruktioner. Dess sammanfattning på en rad används som alternativtext för varje teckning. Rubrikerna ”Description of the figure” och ”Instructions” är våra eller förkortade.',
      },
      {
        en: 'Pictures of others whose licence does not clearly allow a copy are left out: Figures 2.6.13, 3.3.16 and 7.3.14, and the game board in Exercise 10 of Section 4.5. In their place is a link to the author’s page. The photograph in Figure 7.3.13 names its photographer and its own licence.',
        sv: 'Andras bilder, vars licens inte tydligt tillåter en kopia, är utelämnade: Figure 2.6.13, 3.3.16 och 7.3.14 samt spelplanen i Exercise 10 i avsnitt 4.5. I stället finns en länk till författarens sida. Vid fotografiet i Figure 7.3.13 står fotografen och bildens egen licens.',
      },
      {
        en: 'Drawings are stored without data that is not drawn. The rows of matrices stand a little further apart.',
        sv: 'Teckningar sparas utan data som inte ritas. Raderna i matriser står lite längre isär.',
      },
    ],
  },
  'active-calculus': {
    id: 'active-calculus',
    edition: '2026-12-30',
    lang: 'en',
    title: 'Active Calculus',
    authors: ['Matthew Boelkins', 'David Austin', 'Christina Safranski', 'Steven Schlicker'],
    subject: 'calculus',
    licence: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    source: {
      url: 'https://activecalculus.org/single/',
      repository: 'https://github.com/active-calculus/active-calculus-single-mbx',
      commit: '72afd3cd90eaae9252bb9b8aca9e304da3752728',
    },
    contents: 'frontmatter',
    index: 'backmatter-5',
    column: 600,
    // MathJax has `\mbox`, KaTeX does not. A blank in a formula is a line as long as what is missing.
    macros: { '\\mbox': '\\text{#1}', '\\fillinmath': '\\underline{\\phantom{#1}}', '\\degrees': '\\circ' },
    drawings: /^(?:external\/images|generated\/prefigure)\/[\w.-]+\.svg$/,
    // Curves, points and shaded solids in hundreds of colours, which our look has none for: they stay on a white card in both themes.
    authorColours: true,
    rasterAbove: 150_000,
    pictures: {
      'external/images/4_2_RenaultAppletRS.svg': APPLET,
      'external/images/4_3_GGBApplet.svg': APPLET,
      'external/images/4_3_GGBApplet2.svg': APPLET,
      'external/images/6_4_SumpCrock.svg': { removed: true, reason: 'A photograph credited to warreninspect.com; no licence is named, and the page it came from is gone.' },
    },
    dataColours: {},
    indexWords: {},
    // The last one redirects to https on its own, where the page is gone.
    https: ['http://geogebra.org', 'http://gvsu.edu/s/', 'http://www.warreninspect.com/'],
    xml: { root: 'source/main.ptx', components: ['ed2', 'static', 'ed2-static', 'online', 'exercises-ww'], projectsApart: true },
    changes: [
      {
        en: 'The look, the menus and the search are those of Formla.',
        sv: 'Utseendet, menyerna och sökningen är Formlas.',
      },
      {
        en: 'The authors’ drawings keep their colours and stand on a white card, in the dark theme too. Drawings with very many shapes, such as shaded solids, are stored as pictures of the same size on the page.',
        sv: 'Författarnas teckningar har kvar sina färger och står på en vit bakgrund, även i det mörka temat. Teckningar med väldigt många former, till exempel skuggade kroppar, sparas som bilder i samma storlek på sidan.',
      },
      {
        en: 'The online exercises (WeBWorK) are links to the authors’ page; the text around them is kept. Most come from the Open Problem Library, which has a licence that does not allow commercial use.',
        sv: 'Onlineuppgifterna (WeBWorK) är länkar till författarnas sida; texten runt dem är kvar. De flesta kommer från Open Problem Library, vars licens inte tillåter kommersiell användning.',
      },
      {
        en: 'Three screenshots of another person’s applet and one photograph from another site are left out, because no licence for them could be read. Each is a link to the authors’ page.',
        sv: 'Tre skärmbilder av en annan persons applet och ett fotografi från en annan webbplats är utelämnade, eftersom ingen licens för dem kunde läsas. Var och en är en länk till författarnas sida.',
      },
      {
        en: 'The title page, the lists of contents of the chapters and the index page are left out. The index terms are in the search.',
        sv: 'Titelsidan, kapitlens innehållslistor och registersidan är utelämnade. Registrets ord finns i sökningen.',
      },
      {
        en: 'The e-mail address at the end of a preface is left out, as are the buttons for printing a worksheet and the empty space to write in.',
        sv: 'E-postadressen i slutet av ett förord är utelämnad, liksom knapparna för att skriva ut ett arbetsblad och det tomma utrymmet att skriva i.',
      },
      {
        en: 'A paragraph that contains lists or formulas on their own line is divided into several paragraphs, and a footnote stands below its paragraph. Addresses that also answer with https use it.',
        sv: 'Ett stycke som innehåller listor eller formler på egen rad delas i flera stycken, och en fotnot står under sitt stycke. Adresser som även svarar med https använder det.',
      },
    ],
  },
  // The proof that a book written in LaTeX can be converted (LIB-10).
  'lebl-diffyqs': {
    id: 'lebl-diffyqs',
    // The date on the author's title page.
    edition: '2026-12-11',
    lang: 'en',
    title: 'Notes on Diffy Qs',
    authors: ['Jiří Lebl'],
    subject: 'differential-equations',
    // The author offers this one and CC BY-NC-SA 4.0 (LICENSE.md of his source).
    licence: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    source: {
      url: 'https://www.jirka.org/diffyqs/html/',
      repository: 'https://github.com/jirilebl/diffyqs',
      commit: '1ab61e7acf87a7316ba36e617bbc5e7f6d5802ad',
    },
    trial: { chapters: ['intro_chapter'] },
    contents: 'diffyqs-3',
    index: 'diffyqs-15-2',
    column: 600,
    // The author's takes an argument and shows nothing, which KaTeX can only be told so.
    macros: { '\\noalign': '\\@secondoftwo{#1}{}', '\\allowbreak': '{}' },
    drawings: /^figures\/[\w.-]+\.svg$/,
    authorColours: true,
    pictures: {},
    dataColours: {},
    indexWords: {},
    https: [],
    xml: { root: 'diffyqs-out.xml', components: [], made: true },
    changes: [
      {
        en: 'A trial of one chapter. The look is that of Formla; the author’s drawings are as he made them. Answers are folded, lists in columns are in one column and rules beside figures are left out.',
        sv: 'Ett prov med ett kapitel. Utseendet är Formlas; författarens teckningar är som han gjorde dem. Svaren är hopfällda, listor i spalter står i en spalt och linjerna vid figurerna är utelämnade.',
      },
    ],
  },
};
