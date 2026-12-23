// Facts about the project that more than one file needs.
export const BRIXO_REPO_URL = 'https://github.com/OWNER/brixo' // set at publish, with the clone line in the README
export const published = (): boolean => !BRIXO_REPO_URL.includes('/OWNER/')
export const MIN_NODE = 24
