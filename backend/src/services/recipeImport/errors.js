/**
 * Why an import could not produce a recipe. `code` is stable and the app
 * picks its wording from it; `message` is a plain fallback for the CLI.
 */
export class ImportError extends Error {
  /**
   * @param {string} code - bad_url | private_address | blocked | timeout |
   *   not_html | too_big | fetch_failed | no_recipe | empty
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

/** Plain-language message for each error code. */
export const IMPORT_MESSAGES = {
  bad_url: 'That doesn\'t look like a web link.',
  private_address: 'That link points inside your own network, so it can\'t be imported.',
  blocked: 'That site doesn\'t let the app read it. Paste the ingredient list instead.',
  timeout: 'The site took too long to answer.',
  not_html: 'That link isn\'t a recipe page.',
  too_big: 'That page is too big to read.',
  fetch_failed: 'The site couldn\'t be reached.',
  no_recipe: 'No recipe was found on that page. Paste the ingredient list instead.',
  empty: 'There are no ingredients in that text.',
};

/**
 * @param {string} code
 * @returns {ImportError}
 */
export const importError = (code) => new ImportError(code, IMPORT_MESSAGES[code] ?? code);
