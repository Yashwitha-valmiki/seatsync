import React from "react";
import ReactDOM from "react-dom/client";
import { Amplify } from "aws-amplify";
import App from "./App";
import "./styles.css";

const endpoint = import.meta.env.VITE_APPSYNC_URL;
const apiKey = import.meta.env.VITE_APPSYNC_API_KEY;
const region = import.meta.env.VITE_AWS_REGION;

if (endpoint && apiKey && region) {
  Amplify.configure({
    API: {
      GraphQL: {
        endpoint,
        region,
        defaultAuthMode: "apiKey",
        apiKey,
      },
    },
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
