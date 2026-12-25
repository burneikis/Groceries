# Import a recipe from Safari's share sheet (iPhone)

iPhone home-screen web apps can't appear in the share sheet, so this uses an
iOS Shortcut instead. It reads the recipe data from the page you're looking at
in Safari and sends it to your Groceries server. The recipe then waits on the
Recipes tab under "recipes to review"; nothing is saved until you press Save
in the app.

Because the Shortcut reads the page on your phone, it also works for sites
that refuse the server, and for recipes behind your own login.

Your phone has to reach the server when you share, the same as the app does
(home Wi-Fi, or your VPN or Tailscale).

## One-time setup on the iPhone

1. **Allow scripts in Shortcuts.** Settings → Apps → Shortcuts → Advanced →
   turn on **Allow Running Scripts**.
2. **Make the Shortcut.** In the Shortcuts app, tap **+**, name it
   "Add to Groceries", then tap the **ⓘ** (Details) button: turn on
   **Show in Share Sheet** and set the input to **Safari web pages** only.
3. **Add the action "Run JavaScript on Web Page"** with the Shortcut Input,
   and replace its script with:

   ```javascript
   var blocks = Array.prototype.map.call(
     document.querySelectorAll('script[type="application/ld+json"]'),
     function (s) { return s.textContent; }
   );
   completion(JSON.stringify({ url: location.href, title: document.title, ld_json: blocks }));
   ```

4. **Add "Get Contents of URL"** with:
   - URL: `http://YOUR-SERVER:3000/api/recipe-imports` (the address you open the app at)
   - Method: **POST**
   - Headers: `Content-Type` = `application/json`
   - Request Body: **File**, set to the **JavaScript Result**
5. **Add "Get Dictionary Value"**: get the value for `message` in
   **Contents of URL**.
6. **Add "Show Notification"** (or "Show Result") with the **Dictionary Value**.

## Using it

On a recipe page in Safari, tap **Share** → **Add to Groceries**. You'll see
"Chicken Laksa is waiting on the Recipes tab." Open the app, tap **Review**,
check the ingredients and press **Save**.

If the page has no recipe data, the message says so; copy the ingredient list
and use **Import from a link → or paste the ingredient list** in the app.

## What the server accepts

`POST /api/recipe-imports` with JSON `{ url, title?, ld_json?, text? }`:

- `ld_json`: the page's JSON-LD script contents (a string or a list of strings).
  The server reads the recipe from it and fetches nothing.
- Without `ld_json` (or if it has no recipe), the server fetches `url` itself.
- `text`: ingredient text, one per line, instead of a page.

The answer has a `message` to show. Waiting imports are listed by
`GET /api/recipe-imports` and removed with `DELETE /api/recipe-imports/:id`.
