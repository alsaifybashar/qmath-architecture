-- LIB-06: the sections of the library's books that explain a topic (ADR-0067 point 11, README §5.2). The books are static files
-- that no table knows, so the IDs are checked for form and length only, as in `content.book_annotations`. `strict` keeps a list
-- from passing as its elements, and an entry without a field matches nothing, so the two counts differ.
alter table content.topics add column book_sections jsonb not null default '[]'
  constraint topics_book_sections check (
    jsonb_typeof(book_sections) = 'array'
    and jsonb_array_length(book_sections) <= 5
    and jsonb_array_length(book_sections) = jsonb_array_length(jsonb_path_query_array(book_sections,
      'strict $[*] ? (@.bookId like_regex "^[A-Za-z][A-Za-z0-9_.-]{0,127}$" && @.sectionId like_regex "^[A-Za-z][A-Za-z0-9_.-]{0,127}$" && @.title like_regex "^.{1,250}$")'))
  );
