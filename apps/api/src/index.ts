import { APP_NAME } from "@dmaia/shared";

import app from "./app.js";

const port = Number(process.env.PORT ?? 3001);

app.listen(port, () => {
  console.log(`${APP_NAME} API escuchando en el puerto ${port}`);
});
