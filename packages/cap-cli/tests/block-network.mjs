// Preloaded with --import to prove every CLI command works with outbound network access disabled.
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";

const deny = () => {
  throw new Error("NETWORK_ACCESS_BLOCKED");
};
net.Socket.prototype.connect = deny;
net.connect = deny;
net.createConnection = deny;
tls.connect = deny;
dns.lookup = deny;
dns.promises.lookup = deny;
globalThis.fetch = deny;
