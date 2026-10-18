const fs = require('node:fs');
const path = require('node:path');

const image = 'data:image/jpeg;base64,' + fs.readFileSync(path.resolve(__dirname, '../../assets/img/icon.jpg')).toString('base64');
const code = {
  html: '<!-- Keep  two spaces -->\n<div title="quotes & Unicode 🐒">\n    <script>console.log("example");</script>\n</div>\n',
  css: '/* Keep this example comment */\n.example::before {\n    content: "two  spaces, \\\\ and quotes";\n}\n',
  javascript: '// Keep this example comment\nconst template = `Unicode 🐒, ${1 + 2}, </script> and <!--`;\nfunction example() {\n    return "quotes \\\" and backslash \\\\";\n}\n',
};
const diagram = 'flowchart LR\n  Start["Unicode 🐒"] --> Finish["Keep  spaces"]\n';
const rich = `# Export preservation

Unicode 🐒, සිංහල, 日本語. Quotes "double" and 'single', backslash \\.

Inline \`code  with  spaces\` and [a link](https://example.com/path?q=one%20two).

- First item
- Second item
  - Nested item

| Column | Value | Description | More |
| --- | --- | --- | --- |
| Alpha | 42 | ${'wide_table_content_'.repeat(12)} | End |

![Robot, "quoted" alt](${image})

${Object.entries(code).map(([language, text]) => '```' + language + '\n' + text + '```').join('\n\n')}

\`\`\`mermaid
${diagram}\`\`\`

Inline math $E = mc^2$.

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

<pre>Raw pre:  two spaces
    four spaces and &lt;/script&gt;
</pre>

## More content

${Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}. Preserve text wrapping, spacing, and reading controls.`).join('\n\n')}
`;

module.exports = { code, diagram, image, fixtures: { rich, plain: '# Plain export\n\nA short paragraph with **bold**, *italic* and Unicode 🐒.\n' } };
