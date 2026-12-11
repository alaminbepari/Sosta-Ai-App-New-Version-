import type { ArtifactProjectFile, ParsedCodingArtifact } from './artifactParser';
import { slugifyProjectName } from './nextjsProjectBuilder';
import { createZipBlob } from './zipBuilder';

export function triggerSingleFileDownload(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.split('/').pop() || 'artifact.txt';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerProjectZipDownload(
  artifact: ParsedCodingArtifact,
  filesOverride?: ArtifactProjectFile[]
): void {
  const files = filesOverride && filesOverride.length > 0 ? filesOverride : artifact.files;
  const slug = slugifyProjectName(artifact.title || artifact.fileName);

  if (files.length <= 1 && artifact.framework !== 'nextjs') {
    const single = files[0] || {
      path: artifact.fileName || 'artifact.txt',
      content: artifact.code,
    };
    triggerSingleFileDownload(single.path, single.content);
    return;
  }

  const zipBlob = createZipBlob(
    files.map((f) => ({
      path: `${slug}/${f.path}`,
      content: f.content,
    }))
  );
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
