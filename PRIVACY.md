# Privacy

Gallery Grab does not require an account and does not collect, store, or send listing content, image data, browsing history, or personal information to the developer or any third party.

When the user opens the extension popup, it temporarily reads the active eBay item page to identify its item number and loaded gallery image URLs. After the user clicks **Download images** and grants Chrome's optional permissions, the extension requests the selected image files from `i.ebayimg.com` with cookies omitted, builds a ZIP in the browser, and saves it in the user's Downloads folder. Once those permissions have been granted, later popup openings on a listing begin requesting its images immediately, before the button is clicked, so the ZIP is ready sooner; these bytes are held only in the popup's memory. Image bytes and listing details are not retained by the extension after the popup closes.

The extension contains no analytics, advertising, remote code, or backend service. Chrome may retain its normal download history and the file the user chose to save.
