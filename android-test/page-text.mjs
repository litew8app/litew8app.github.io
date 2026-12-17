// Prints the text the app's page is showing, through the web view's debug port (forwarded to 9333 by check.sh).
const t = (await (await fetch("http://127.0.0.1:9333/json")).json()).find(x => x.type === "page");
const ws = new WebSocket(t.webSocketDebuggerUrl);
ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "document.body.innerText" } }));
ws.onmessage = m => { console.log(JSON.parse(m.data).result.result.value); ws.close(); process.exit(0); };
setTimeout(() => process.exit(1), 8000);
