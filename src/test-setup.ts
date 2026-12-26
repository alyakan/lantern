import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { quietActWarnings } from "./lib/quietActWarnings";

// How long findBy… and waitFor wait. The tests that draw the whole app share the computer with every other file, and a step of
// theirs can then take longer than the second these have by default.
configure({ asyncUtilTimeout: 10_000 });

quietActWarnings(console);
