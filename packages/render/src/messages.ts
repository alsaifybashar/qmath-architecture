export type RenderLocale = 'en' | 'sv';

const MESSAGES = {
  en: {
    loading: 'Loading the visualization…',
    unavailable: 'This visualization could not be shown.',
    graphOf: (fn: string) => `Graph of y = ${fn}`,
    graphsOf: (names: string) => `Graphs of ${names}`,
    surfaceOf: (fn: string) => `Surface z = ${fn}`,
    noValue: (x: string) => `The curve has no value at x = ${x}.`,
    missing: 'no value',
    outside: (value: string) => `${value} (outside the picture)`,
    slope: (point: string, slope: string) => `Point ${point}. Slope of the tangent: ${slope}.`,
    noSlope: (point: string) => `Point ${point}. The slope is not defined here.`,
    tangent: 'Tangent',
    secant: 'Secant',
    secantSlope: (point: string, slope: string) => `Second point ${point}. Slope of the secant: ${slope}.`,
    noSecant: {
      samePoint: () => 'No secant: it needs two points.',
      noStart: () => 'No secant: the curve has no value at x.',
      outside: (end: string) => `No secant: x + h = ${end} is outside the graph.`,
      noEnd: (end: string) => `No secant: the curve has no value at x + h = ${end}.`,
      inexact: () => 'No secant: its slope cannot be calculated accurately with this h.',
    },
    from: 'From a',
    to: 'To b',
    rectangles: 'Rectangles n',
    area: (from: string, to: string, n: number) => `Area between the curve and the x-axis from ${from} to ${to}, ${n} ${n === 1 ? 'rectangle' : 'rectangles'}.`,
    sum: (sum: string) => `Sum: ${sum}.`,
    noSum: 'The sum is not defined: the curve has no value in the middle of a rectangle.',
    matrixOf: (row1: string, row2: string) => `The unit square moved by the matrix with rows ${row1} and ${row2}.`,
    determinant: (det: string) => `Determinant: ${det}.`,
    vector: (name: string) => `Vector ${name}`,
    moveHint: (names: string) => `Drag ${names}, or tap where the arrow should point. By keyboard: the arrow keys, with Shift for long steps.`,
    turnVector: 'Turn v around',
    turnPicture: 'Turn the picture around',
    readyMatrices: 'Matrices from the text',
    readyMatrix: (row1: string, row2: string) => `The matrix with rows ${row1} and ${row2}`,
    eigenOf: 'The matrix A takes the vector v to Av.',
    eigenGoal: 'Try to move v so that v and Av lie on the same line. If v is not the zero vector, it is then an eigenvector.',
    eigenZero: 'v is the zero vector, which is never an eigenvector.',
    eigenOn: 'v and Av lie on the same line.',
    eigenOff: 'v and Av do not lie on the same line.',
    eigenNear: 'v and Av lie almost on the same line, but not quite.',
    eigenValue: (equation: string, value: string) => `Av ${equation}v, so v is an eigenvector with the eigenvalue ${value}.`,
    eigenKernel: 'Av is the zero vector, so v is an eigenvector with the eigenvalue 0.',
    angle: (degrees: string) => `Angle between them: ${degrees}°.`,
    tinyAngle: 'Angle between them: less than 0.1°.',
    straightAngle: 'Angle between them: more than 179.9°.',
    showLines: 'Show the eigenvector lines',
    hideLines: 'Hide the eigenvector lines',
    eigenNone: 'The matrix has no real eigenvalues and no real eigenvectors.',
    eigenEvery: (value: string) => `The only eigenvalue is ${value}. Every vector except the zero vector is an eigenvector.`,
    eigenOne: (value: string) => `The only eigenvalue is ${value}. All its eigenvectors lie on one line.`,
    eigenTwo: (first: string, second: string) => `The eigenvalues are ${first} and ${second}. Each has its own line of eigenvectors.`,
    combinationOf: (a: string, b: string) => `The vectors v and w, their multiples ${a}v and ${b}w, and the sum s. Change ${a} and ${b} to move s.`,
    spanPlane: 'v and w do not lie on the same line. They are linearly independent, and their span is the whole plane.',
    spanLine: 'v and w lie on the same line. They are linearly dependent, and their span is only that line.',
    spanOne: (zero: string, other: string) => `${zero} is the zero vector. v and w are linearly dependent, and their span is only the line along ${other}.`,
    spanOrigin: 'v and w are both the zero vector. Their span is only the origin.',
    transformOf: 'The dashed square is the unit square. The matrix A moves it to the shaded green shape, and moves the grid in the same way.',
    areaTimes: (factor: string) => `Every area is multiplied by ${factor}.`,
    areaSame: 'Every area stays the same.',
    mirrored: 'The determinant is negative: the plane is also mirrored.',
    ontoLine: 'The whole plane lands on one line, so every area becomes 0.',
    ontoOrigin: 'The whole plane lands on the origin, so every area becomes 0.',
    projectionOf: { line: (p: string) => `The vector b and its projection ${p} onto a line.`, plane: (p: string) => `The vector b and its projection ${p} onto a plane.` },
    closest: { line: (p: string) => `${p} is the point on the line that is closest to b.`, plane: (p: string) => `${p} is the point in the plane that is closest to b.` },
    already: { line: (p: string) => `b already lies on the line, so ${p} = b.`, plane: (p: string) => `b already lies in the plane, so ${p} = b.` },
    perpendicular: { line: (p: string) => `b is perpendicular to the line, so ${p} is the zero vector.`, plane: (p: string) => `b is perpendicular to the plane, so ${p} is the zero vector.` },
    distance: { line: (n: string) => `Distance from b to the line: ${n}.`, plane: (n: string) => `Distance from b to the plane: ${n}.` },
    noDirection: (p: string) => `The vector to project onto is zero. It spans only the origin, so ${p} is the zero vector.`,
    noDirections: (p: string) => `Both vectors to project onto are zero. They span only the origin, so ${p} is the zero vector.`,
    onlyLine: (a: string) => `${a}₁ and ${a}₂ are linearly dependent, so they span only a line and not a plane.`,
    fourierOf: (terms: number, all: number) => `Sum of cosine terms: ${terms} of ${all}. The coefficients are not rounded in the sum.`,
    terms: 'Terms n',
    values: 'Values',
    termSum: 'Sum of n terms',
    meets: 'The sum meets every value.',
    misses: (distance: string) => `Largest distance between the sum and a value: ${distance}.`,
    multiplyVector: 'Multiply v by A and scale',
    powerOf: 'The button replaces v by Av, divided by the component that is largest in absolute value, so that this component becomes 1.',
    singularOf: 'The vector x has length 1, so its tip lies on the dashed circle. The matrix A moves that circle to the shaded green shape. Try to move x so that Ax is as long or as short as possible.',
    singularFirst: 'the largest length there is, so the first singular value.',
    singularSecond: 'the smallest length there is, so the second singular value.',
    singularEvery: 'the same length for every x, so both singular values.',
    cosineOf: (j: string, size: number) => `The vector x = F${j}v${j}: its ${size} components, and the cosine curve that they lie on.`,
    component: 'Components of x',
    cosineCurve: 'Cosine curve',
    rotate: 'Rotation',
    play: 'Play',
    pause: 'Pause',
    nextStep: 'Next step',
    previousStep: 'Previous step',
    story: 'Step by step',
    storyPlace: 'Place in the explanation',
    percent: (n: number) => `${n}%`,
    stepShort: (n: number, total: number) => `${n} of ${total}`,
    storyLeft: 'You have changed the figure. Play or take a step to go back to the explanation.',
    showAll: 'Show all steps',
    reset: 'Start over',
    stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
    power: (mantissa: string, exponent: string) => `${mantissa} times 10 to the power of ${exponent}`,
  },
  sv: {
    loading: 'Laddar visualiseringen…',
    unavailable: 'Visualiseringen kunde inte visas.',
    graphOf: (fn: string) => `Graf för y = ${fn}`,
    graphsOf: (names: string) => `Grafer för ${names}`,
    surfaceOf: (fn: string) => `Yta z = ${fn}`,
    noValue: (x: string) => `Kurvan har inget värde i x = ${x}.`,
    missing: 'saknar värde',
    outside: (value: string) => `${value} (utanför bilden)`,
    slope: (point: string, slope: string) => `Punkt ${point}. Tangentens lutning: ${slope}.`,
    noSlope: (point: string) => `Punkt ${point}. Lutningen är inte definierad här.`,
    tangent: 'Tangent',
    secant: 'Sekant',
    secantSlope: (point: string, slope: string) => `Andra punkten ${point}. Sekantens lutning: ${slope}.`,
    noSecant: {
      samePoint: () => 'Ingen sekant: den behöver två punkter.',
      noStart: () => 'Ingen sekant: kurvan har inget värde i x.',
      outside: (end: string) => `Ingen sekant: x + h = ${end} ligger utanför grafen.`,
      noEnd: (end: string) => `Ingen sekant: kurvan har inget värde i x + h = ${end}.`,
      inexact: () => 'Ingen sekant: dess lutning kan inte beräknas noggrant med detta h.',
    },
    from: 'Från a',
    to: 'Till b',
    rectangles: 'Rektanglar n',
    area: (from: string, to: string, n: number) => `Arean mellan kurvan och x-axeln från ${from} till ${to}, ${n} ${n === 1 ? 'rektangel' : 'rektanglar'}.`,
    sum: (sum: string) => `Summa: ${sum}.`,
    noSum: 'Summan är inte definierad: kurvan saknar värde mitt i en rektangel.',
    matrixOf: (row1: string, row2: string) => `Enhetskvadraten avbildad med matrisen med raderna ${row1} och ${row2}.`,
    determinant: (det: string) => `Determinant: ${det}.`,
    vector: (name: string) => `Vektorn ${name}`,
    moveHint: (names: string) => `Dra ${names}, eller tryck där pilen ska peka. Med tangentbordet: piltangenterna, med Skift för långa steg.`,
    turnVector: 'Vrid v ett varv',
    turnPicture: 'Vrid bilden ett varv',
    readyMatrices: 'Matriser från texten',
    readyMatrix: (row1: string, row2: string) => `Matrisen med raderna ${row1} och ${row2}`,
    eigenOf: 'Matrisen A gör om vektorn v till Av.',
    eigenGoal: 'Försök flytta v så att v och Av ligger på samma linje. Om v inte är nollvektorn är v då en egenvektor.',
    eigenZero: 'v är nollvektorn, som aldrig är en egenvektor.',
    eigenOn: 'v och Av ligger på samma linje.',
    eigenOff: 'v och Av ligger inte på samma linje.',
    eigenNear: 'v och Av ligger nästan på samma linje, men inte riktigt.',
    eigenValue: (equation: string, value: string) => `Av ${equation}v, så v är en egenvektor med egenvärdet ${value}.`,
    eigenKernel: 'Av är nollvektorn, så v är en egenvektor med egenvärdet 0.',
    angle: (degrees: string) => `Vinkeln mellan dem: ${degrees}°.`,
    tinyAngle: 'Vinkeln mellan dem: mindre än 0,1°.',
    straightAngle: 'Vinkeln mellan dem: mer än 179,9°.',
    showLines: 'Visa egenvektorernas linjer',
    hideLines: 'Dölj egenvektorernas linjer',
    eigenNone: 'Matrisen har inga reella egenvärden och inga reella egenvektorer.',
    eigenEvery: (value: string) => `Det enda egenvärdet är ${value}. Alla vektorer utom nollvektorn är egenvektorer.`,
    eigenOne: (value: string) => `Det enda egenvärdet är ${value}. Alla dess egenvektorer ligger på en linje.`,
    eigenTwo: (first: string, second: string) => `Egenvärdena är ${first} och ${second}. Vart och ett har sin egen linje av egenvektorer.`,
    combinationOf: (a: string, b: string) => `Vektorerna v och w, deras multiplar ${a}v och ${b}w, och summan s. Ändra ${a} och ${b} för att flytta s.`,
    spanPlane: 'v och w ligger inte på samma linje. De är linjärt oberoende och deras linjära hölje är hela planet.',
    spanLine: 'v och w ligger på samma linje. De är linjärt beroende och deras linjära hölje är bara den linjen.',
    spanOne: (zero: string, other: string) => `${zero} är nollvektorn. v och w är linjärt beroende och deras linjära hölje är bara linjen längs ${other}.`,
    spanOrigin: 'v och w är båda nollvektorn. Deras linjära hölje är bara origo.',
    transformOf: 'Den streckade kvadraten är enhetskvadraten. Matrisen A flyttar den till den fyllda gröna figuren, och flyttar rutnätet på samma sätt.',
    areaTimes: (factor: string) => `Alla areor multipliceras med ${factor}.`,
    areaSame: 'Alla areor förblir lika stora.',
    mirrored: 'Determinanten är negativ: planet speglas också.',
    ontoLine: 'Hela planet hamnar på en linje, så alla areor blir 0.',
    ontoOrigin: 'Hela planet hamnar i origo, så alla areor blir 0.',
    projectionOf: { line: (p: string) => `Vektorn b och dess projektion ${p} på en linje.`, plane: (p: string) => `Vektorn b och dess projektion ${p} på ett plan.` },
    closest: { line: (p: string) => `${p} är den punkt på linjen som ligger närmast b.`, plane: (p: string) => `${p} är den punkt i planet som ligger närmast b.` },
    already: { line: (p: string) => `b ligger redan på linjen, så ${p} = b.`, plane: (p: string) => `b ligger redan i planet, så ${p} = b.` },
    perpendicular: { line: (p: string) => `b är vinkelrät mot linjen, så ${p} är nollvektorn.`, plane: (p: string) => `b är vinkelrät mot planet, så ${p} är nollvektorn.` },
    distance: { line: (n: string) => `Avstånd från b till linjen: ${n}.`, plane: (n: string) => `Avstånd från b till planet: ${n}.` },
    noDirection: (p: string) => `Vektorn att projicera på är noll. Den spänner bara upp origo, så ${p} är nollvektorn.`,
    noDirections: (p: string) => `Båda vektorerna att projicera på är noll. De spänner bara upp origo, så ${p} är nollvektorn.`,
    onlyLine: (a: string) => `${a}₁ och ${a}₂ är linjärt beroende, så de spänner bara upp en linje och inte ett plan.`,
    fourierOf: (terms: number, all: number) => `Summa av cosinustermer: ${terms} av ${all}. Koefficienterna avrundas inte i summan.`,
    terms: 'Termer n',
    values: 'Värden',
    termSum: 'Summan av n termer',
    meets: 'Summan går genom alla värden.',
    misses: (distance: string) => `Största avståndet mellan summan och ett värde: ${distance}.`,
    multiplyVector: 'Multiplicera v med A och skala',
    powerOf: 'Knappen ersätter v med Av, delad med den komponent som är störst till beloppet, så att den komponenten blir 1.',
    singularOf: 'Vektorn x har längden 1, så dess spets ligger på den streckade cirkeln. Matrisen A flyttar cirkeln till den fyllda gröna figuren. Försök flytta x så att Ax blir så lång eller så kort som möjligt.',
    singularFirst: 'den största längd som finns, alltså det första singulärvärdet.',
    singularSecond: 'den minsta längd som finns, alltså det andra singulärvärdet.',
    singularEvery: 'samma längd för alla x, alltså båda singulärvärdena.',
    cosineOf: (j: string, size: number) => `Vektorn x = F${j}v${j}: dess ${size} komponenter och cosinuskurvan som de ligger på.`,
    component: 'Komponenter i x',
    cosineCurve: 'Cosinuskurva',
    rotate: 'Rotation',
    play: 'Spela',
    pause: 'Pausa',
    nextStep: 'Nästa steg',
    previousStep: 'Föregående steg',
    story: 'Steg för steg',
    storyPlace: 'Plats i förklaringen',
    percent: (n: number) => `${n} %`,
    stepShort: (n: number, total: number) => `${n} av ${total}`,
    storyLeft: 'Du har ändrat figuren. Spela upp eller ta ett steg för att gå tillbaka till förklaringen.',
    showAll: 'Visa alla steg',
    reset: 'Börja om',
    stepOf: (n: number, total: number) => `Steg ${n} av ${total}`,
    power: (mantissa: string, exponent: string) => `${mantissa} gånger 10 upphöjt till ${exponent}`,
  },
} satisfies Record<RenderLocale, unknown>;

export type RenderMessages = (typeof MESSAGES)['en'];

export function renderMessages(locale: RenderLocale): RenderMessages {
  return MESSAGES[locale];
}

// Made once: a new format takes longer than all else in a slider move.
const formatsOf = (options: Intl.NumberFormatOptions) => ({ en: new Intl.NumberFormat('en', options), sv: new Intl.NumberFormat('sv', options) });
const SHORT = formatsOf({ maximumFractionDigits: 3, maximumSignificantDigits: 3, roundingPriority: 'morePrecision', useGrouping: false });
const PLAIN = formatsOf({ maximumFractionDigits: 3 });

/**
 * Up to three decimals with the locale's decimal sign; very large and very small numbers as 1.235·10⁶. Anything below
 * `noise` counts as a rounding error and becomes 0.
 */
export function formatNumber(n: number, locale: RenderLocale, noise = 1e-10): string {
  const size = Math.abs(n);
  if (size === 0 || size < noise) return '0';
  if (size >= 1e-4 && size < 1e6) {
    return SHORT[locale].format(n);
  }
  const [mantissa, exponent = ''] = n.toExponential(3).split('e');
  const power = [...exponent.replace('+', '')].map((c) => (c === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])).join('');
  return `${PLAIN[locale].format(Number(mantissa))}·10${power}`;
}

/** `formatNumber` for screen readers, which read raised digits wrong or not at all: "minus 1.235 times 10 to the power of 6". */
export const sayNumber: typeof formatNumber = (n, locale, noise) => {
  const seen = formatNumber(n, locale, noise);
  if (!seen.includes('·')) return seen;
  const [mantissa = '', exponent = ''] = Math.abs(n).toExponential(3).split('e');
  const power = renderMessages(locale).power(PLAIN[locale].format(Number(mantissa)), exponent.replace('+', '').replace('-', 'minus '));
  return n < 0 ? `minus ${power}` : power;
};

/** "1.5, 2" in English and "1,5; 2" in Swedish. */
export const formatList = (numbers: readonly number[], locale: RenderLocale, format = formatNumber) =>
  numbers.map((n) => format(n, locale)).join(locale === 'sv' ? '; ' : ', ');

export const formatPoint = (point: readonly number[], locale: RenderLocale, format = formatNumber) => `(${formatList(point, locale, format)})`;
