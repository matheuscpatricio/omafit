export { headers } from "../security-headers.js";
import { handleAutoDispatchRequest } from "../reengagement-dispatch.server.js";

export async function action({ request }) {
  return handleAutoDispatchRequest(request);
}
