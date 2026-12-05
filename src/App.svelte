<script lang="ts">
  import { APP_TITLE as title } from "./lib/app-info";
</script>

<main class="workbench">
  <h1>{title}</h1>
  <p>Workbench placeholder: layout arrives with m0-workbench-layout.</p>
</main>

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    font-family: system-ui, sans-serif;
  }
  .workbench {
    display: grid;
    place-content: center;
    height: 100vh;
    text-align: center;
  }
  h1 {
    margin: 0 0 0.5rem;
    font-weight: 600;
  }
</style>
