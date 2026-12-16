<template>
  <svg class="farm-scene" viewBox="0 0 480 166" fill="none" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <path fill="var(--sky)" d="M0 0h480v166H0z" />
    <g class="sun">
      <circle cx="107" cy="60" r="29" fill="#ffd579" />
      <path fill="#fff" opacity=".85" d="M37 46c0-5 5-9 11-8 3-16 27-17 31 0 6-3 15 1 16 8zM356 32c2-5 7-6 11-5 4-13 24-12 26 1 6-2 10 0 12 4z" />
      <path d="M188 36q5-2 9 4 2-6 8-6m-32 15q3-2 7 3 2-5 7-5" stroke="#557381" stroke-linecap="round" stroke-width="2" />
    </g>
    <g class="moon" fill="#fff3d5">
      <path d="M108 32a26 26 0 1 0 26 36 26 26 0 0 1-26-36" />
      <circle cx="42" cy="42" r="1.5" />
      <circle cx="170" cy="67" r="1.8" />
      <circle cx="223" cy="39" r="1.5" />
      <circle cx="381" cy="20" r="1.8" />
      <circle cx="421" cy="64" r="1.2" />
      <circle cx="291" cy="24" r="1.2" />
    </g>
    <path fill="var(--hill)" d="M0 79Q51 56 122 81T244 85q77-30 139-9t97-2v92H0Z" />
    <path fill="var(--far)" d="M0 85q59 12 119 12 46 0 99-12 58-13 141 4t121 1v76H0Z" />
    <path fill="var(--tree)" d="M243 99c0-22 6-44 10-44s9 22 9 44zm-17-1c0-17 5-33 8-33s7 16 7 33zm159 5c0-23 7-42 10-42s10 19 10 42z" />
    <g stroke-linejoin="round">
      <path fill="var(--wall)" d="M269 101V73l50-22 27 24v28z" />
      <path fill="var(--side)" d="M269 75h27v27h-27z" />
      <path fill="var(--roof)" d="M328 49h10v20h-10zM257 76l21-26h41l-22 26z" />
      <path d="m294 76 25-26 29 26" stroke="var(--roof)" stroke-width="6" stroke-linecap="round" />
      <path fill="var(--door)" d="M311 101V82h19v19zM275 84h10v9h-10z" />
      <path d="m312 84 16 16m0-16-16 16" stroke="var(--wall)" stroke-width="1.6" />
      <path fill="var(--window)" d="M316 66h8v8h-8z" />
    </g>
    <path fill="var(--field)" d="M0 116q84 9 157-7t148-11q83 6 175 26v42H0Z" />
    <path fill="var(--tree)" d="M0 95q95 11 239 71H0Zm356 8c-10 0-11-14-7-22 3-6 5-14 14-14s17 23 11 32q-4 6-18 4Z" />
    <path fill="var(--near)" d="M0 116q72 5 161 50H0Zm232 50q73-48 248-69v69Z" />
    <path d="M149 163q84-42 160-58-62 21-107 58m62-3q44-26 125-41-36 11-83 41m29 3q52-24 145-34v8q-69 10-106 26" fill="var(--row)" />
    <path d="M-5 139q99-26 219-24M298 100q-61 7-108 26-20 9-19 13c2 7 36 12 57 29h32c-36-22-108-19-66-39q40-18 104-29" fill="var(--path)" />
    <path d="M71 130q55 8 109 36H59zm253 36q92-12 156-9v9Z" fill="var(--tree)" />
    <g fill="var(--near)">
      <ellipse cx="76" cy="101" rx="17" ry="23" />
      <ellipse cx="48" cy="90" rx="23" ry="33" />
    </g>
    <path d="M48 93v32m28-20v19m286-34v19" stroke="var(--door)" stroke-width="4" stroke-linecap="round" />
    <path d="M277 128q43-15 96-22m-88 14v11m20-17v12m22-18v13m20-17v13m20-16v13" stroke="var(--wall)" stroke-width="3" stroke-linecap="round" />
  </svg>
</template>

<style scoped>
.farm-scene {
  display: block;
  width: 100%;
  --sky: #dceef9;
  --hill: #aacdcc;
  --far: #92b79d;
  --tree: #467860;
  --field: #f5d581;
  --near: #70a475;
  --row: #bad084;
  --wall: #fff7e9;
  --side: #f3cc9a;
  --roof: #b85d46;
  --door: #755045;
  --window: #795446;
  --path: #fff0cb;
}

.dark .farm-scene {
  --sky: #243450;
  --hill: #364e6f;
  --far: #3f6474;
  --tree: #203e40;
  --field: #9b8d5e;
  --near: #345856;
  --row: #718565;
  --wall: #e5c899;
  --side: #b78461;
  --roof: #7c4942;
  --door: #4a3840;
  --window: #ffdf8b;
  --path: #ddbb80;
}

.moon,
.dark .sun {
  display: none;
}

.dark .moon {
  display: inline;
}
</style>
