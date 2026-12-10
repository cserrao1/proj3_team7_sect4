Sample CSV files for testing uploads. Every student is made up.

Upload them from Documents (or Upload documents), choosing the department in the department box first.

File                              Upload it to           Rows  What it tests
--------------------------------  ---------------------  ----  ------------------------------------------------
retriever-care-sample.csv         Retriever Care          36   Normal upload with a Department column. 12 students.
retriever-essentials-sample.csv   Retriever Essentials    36   Normal upload. 12 students; several are also in the Care file.
department-1-sample.csv           Department 1            24   No Department column: rows count under the department you pick. 6 students.
department-2-sample.csv           Department 2            24   Normal upload. 6 students.
test-skipped-rows.csv             any department           6   Imperfect file (see below).
test-wrong-department.csv         Retriever Care           3   Should be refused (see below).

After uploading the first four there are 18 different students in total. Students who appear in more
than one department's file are counted once. Dates run from 1 Oct to 4 Dec 2026, so the week, month and
quarter comparisons on the Dashboard and Reports have something to compare. GPA is made up by the app.

What to expect
- test-skipped-rows.csv: the upload goes through with warnings. Two rows are skipped for the student list
  (a blank name, and the code AK12, which isn't 2 letters + 4 numbers), and "Resource 99" is flagged because
  it isn't on the resource list.
- test-wrong-department.csv: the whole upload is refused, because one row names Department 1 but the upload is
  for Retriever Care. Nothing is saved.
- Uploading a file to a department other than your own as a department worker should be refused.

Things to try by role
- Admin or department head: upload all four sample files, then look at every page. Names and codes are visible.
- Department worker (set to Retriever Care): you can only upload to Retriever Care. You can see your own
  department's pages and budget, but student names and codes show as [Redacted].
- Guest: sees only the Preview screen with sample data. Nothing from these files appears.
- Admin: delete one uploaded document and check the totals change.
