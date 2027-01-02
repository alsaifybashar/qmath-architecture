import type { AccountMessages } from './messages';

/** Suggestions only: another university can be typed. */
const UNIVERSITIES = [
  'Blekinge Tekniska Högskola',
  'Chalmers tekniska högskola',
  'Göteborgs universitet',
  'Högskolan Dalarna',
  'Högskolan i Borås',
  'Högskolan i Gävle',
  'Högskolan i Halmstad',
  'Högskolan i Skövde',
  'Högskolan Kristianstad',
  'Högskolan Väst',
  'Jönköping University',
  'Karlstads universitet',
  'Karolinska Institutet',
  'KTH',
  'Linköpings universitet',
  'Linnéuniversitetet',
  'Luleå tekniska universitet',
  'Lunds universitet',
  'Malmö universitet',
  'Mittuniversitetet',
  'Mälardalens universitet',
  'Stockholms universitet',
  'Sveriges lantbruksuniversitet',
  'Södertörns högskola',
  'Umeå universitet',
  'Uppsala universitet',
  'Örebro universitet',
];

interface Props {
  m: AccountMessages;
  /** What the profile has, on the account page. */
  values?: Record<string, unknown> | undefined;
  required?: boolean;
}

const shown = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? value : undefined);

export function PersonFields({ m, values, required = true }: Props) {
  return (
    <>
      <div className="qm-pair">
        <div>
          <label htmlFor="firstName">{m.firstName}</label>
          <input id="firstName" name="firstName" autoComplete="given-name" maxLength={80} defaultValue={shown(values?.['firstName'])} required={required} />
        </div>
        <div>
          <label htmlFor="lastName">{m.lastName}</label>
          <input id="lastName" name="lastName" autoComplete="family-name" maxLength={80} defaultValue={shown(values?.['lastName'])} required={required} />
        </div>
      </div>
      <label htmlFor="dateOfBirth">{m.dateOfBirth}</label>
      <input id="dateOfBirth" name="dateOfBirth" type="date" autoComplete="bday" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} defaultValue={shown(values?.['dateOfBirth'])} required={required} />
    </>
  );
}

export function StudyFields({ m, values, required = true }: Props) {
  return (
    <>
      <label htmlFor="university">{m.university}</label>
      <input id="university" name="university" list="universities" autoComplete="off" maxLength={120} defaultValue={shown(values?.['university'])} required={required} />
      <datalist id="universities">
        {UNIVERSITIES.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="qm-pair">
        <div>
          <label htmlFor="studyYear">{m.studyYear}</label>
          <select id="studyYear" name="studyYear" defaultValue={shown(values?.['studyYear']) ?? ''} required={required}>
            <option value="">{m.choose}</option>
            {[1, 2, 3, 4, 5].map((year) => (
              <option key={year} value={year}>
                {m.year} {year}
              </option>
            ))}
            <option value={6}>{m.yearLast}</option>
          </select>
        </div>
        <div>
          <label htmlFor="program">{m.program}</label>
          <input id="program" name="program" autoComplete="off" maxLength={120} defaultValue={shown(values?.['program'])} required={required} />
        </div>
      </div>
    </>
  );
}
