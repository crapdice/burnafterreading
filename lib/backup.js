/**
 * backup.js — Logic for exporting bookmarks in NETSCAPE-Bookmark-file-1 format.
 */

/**
 * Escapes HTML characters for safe inclusion in the backup file.
 */
function escapeHtml(str) {
    if (!str) return "";
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

/**
 * Recursively converts a Chrome bookmark tree to the Netscape HTML format.
 */
function treeToNetscape(nodes, level = 0) {
    let out = "";
    const indent = "    ".repeat(level);
    for (const node of nodes) {
        if (node.url) {
            // Bookmark entry
            const addDate = Math.floor((node.dateAdded || Date.now()) / 1000);
            out += `${indent}<DT><A HREF="${node.url}" ADD_DATE="${addDate}">${escapeHtml(node.title || "")}</A>\n`;
        } else if (node.children) {
            // Folder entry (skip the absolute root node "0")
            const addDate = Math.floor((node.dateAdded || Date.now()) / 1000);
            const modDate = Math.floor((node.dateGroupModified || Date.now()) / 1000);

            let title = node.title || "";
            if (node.id === "1") title = "Bookmarks Bar";
            if (node.id === "2") title = "Other Bookmarks";
            if (node.id === "mobile") title = "Mobile Bookmarks";

            if (node.id !== "0") {
                out += `${indent}<DT><H3 ADD_DATE="${addDate}" LAST_MODIFIED="${modDate}">${escapeHtml(title)}</H3>\n`;
                out += `${indent}<DL><p>\n`;
                out += treeToNetscape(node.children, level + 1);
                out += `${indent}</DL><p>\n`;
            } else {
                out += treeToNetscape(node.children, level);
            }
        }
    }
    return out;
}

/**
 * Generates the full Netscape-compatible HTML string for the entire bookmark tree.
 */
export async function generateBackupHtml() {
    const tree = await chrome.bookmarks.getTree();

    return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
${treeToNetscape(tree, 1)}
</DL><p>\n`;
}
