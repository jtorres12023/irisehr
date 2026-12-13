import "dotenv/config";
import { assertE2EEnvironment } from "../../../src/lib/demo/environment";
assertE2EEnvironment(process.env);
