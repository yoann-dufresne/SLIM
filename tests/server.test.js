// Tests of a running server: refused requests, then a normal analysis.
// SLIM_URL=http://127.0.0.1:8080 node --test tests/server.test.js
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');

const URL_ = process.env.SLIM_URL || 'http://127.0.0.1:8080';


// ----- Tools -----

const get = async (path) => {
	let res = await fetch(URL_ + path);
	return {status: res.status, type: res.headers.get('content-type'), headers: res.headers, body: await res.text()};
};
const newToken = async () => (await get('/token_generation')).body;
const list = async (token) => JSON.parse((await get('/list?token=' + token)).body);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const upload = async (token, files) => {
	let form = new FormData();
	form.append('token', token);
	for (let [name, content] of Object.entries(files))
		form.append('uploads[]', new Blob([content]), name);
	let res = await fetch(URL_ + '/upload', {method: 'POST', body: form, signal: AbortSignal.timeout(30000)});
	return {status: res.status, body: await res.text()};
};

// Same request as the web page
const run = async (token, config, configToken = token) => {
	let form = new FormData();
	form.append('config', new Blob([JSON.stringify({token: configToken, mail: 'aaa', ...config})]), 'config.log');
	form.append('token', token);
	let res = await fetch(URL_ + '/run', {method: 'POST', body: form, signal: AbortSignal.timeout(30000)});
	return {status: res.status, body: await res.text()};
};

const waitEnd = async (token) => {
	for (let i=0 ; i<120 ; i++) {
		let status = JSON.parse((await get('/status?token=' + token)).body);
		if (['ended', 'aborted'].includes(status.global))
			return status;
		await sleep(1000);
	}
	throw new Error('The pipeline does not end');
};

const module_ = (name, inputs, outputs, params = {}) => ({name, params: {inputs, outputs, params}});

// Minimal tar.gz writer, to build hostile archives
const tarGz = (entries) => {
	let blocks = [];
	for (let {name, content = '', type = '0', link = ''} of entries) {
		let header = Buffer.alloc(512);
		let data = Buffer.from(content);
		header.write(name, 0);
		header.write('0000644\0', 100);
		header.write('0000000\0', 108);
		header.write('0000000\0', 116);
		header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
		header.write('00000000000\0', 136);
		header.write('        ', 148);
		header.write(type, 156);
		header.write(link, 157);
		header.write('ustar\x0000', 257);
		header.write(header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
		blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
	}
	blocks.push(Buffer.alloc(1024));
	return zlib.gzipSync(Buffer.concat(blocks));
};


// ----- Data of a small run -----

const PRIMERS = {
	'forwardA': 'ACCTGCCTAGCGTCG', 'forwardB': 'GAATGCCTAGCGTCG',
	'reverseB': 'GAATCTCCAAATCGG', 'reverseC': 'ACTACTCCAAATCGG'
};
const PRIMERS_FASTA = Object.entries(PRIMERS).map(([name, seq]) => `>${name}\n${seq}\n`).join('');
const T2S = 'run,sample,forward,reverse\r\nlib1,sampleA,forwardA,reverseB\r\nlib1,sampleB,forwardB,reverseC\r\n';
const INSERT = 'TTGACAGGATTCAGGCATACCGATGGCAATTCGGATCAAGTCCGTAAGCTAGGCTTACGATCGGAACTTGCAGT';

const reverseComplement = (seq) => [...seq].reverse().map((c) => ({A: 'T', T: 'A', C: 'G', G: 'C'})[c]).join('');

const fastq = (side) => {
	let reads = '';
	let idx = 0;
	for (let [fwd, rev, count] of [['forwardA', 'reverseB', 5], ['forwardB', 'reverseC', 3]])
		for (let i=0 ; i<count ; i++) {
			let seq = side == 1 ? PRIMERS[fwd] + INSERT : PRIMERS[rev] + reverseComplement(INSERT);
			reads += `@read${idx++}\n${seq}\n+\n${'I'.repeat(seq.length)}\n`;
		}
	return reads;
};

// Configuration built by the web page for the demultiplexer
const demultiplexer = (tags = 'tags.csv') => {
	let base = tags.slice(0, -4);
	let outputs = {};
	for (let prefix of [base, base + '_lib1', base + '_lib1_sampleA', base + '_lib1_sampleB']) {
		let joker = prefix.includes('sample') ? '' : '*';
		for (let side of ['fwd', 'rev'])
			outputs[`${prefix}${joker}_${side}.fastq`] = `${prefix}${joker}_${side}.fastq`;
	}
	return module_('demultiplexer',
		{tags: tags, primers: 'primers.fasta', lib1_R1: 'lib1_R1.fastq', lib1_R2: 'lib1_R2.fastq'},
		outputs, {trim_end: false, trim_length: '1', mistags: true, errors: '0'});
};


// ----- Refused requests -----

const BAD_TOKENS = ['', '.', '..', '../..', '../../etc', 'a'.repeat(29), 'a'.repeat(31),
	'a'.repeat(29) + '/', '__proto__', 'constructor', 'x; touch PWNED'];

test('malformed tokens are refused everywhere', async () => {
	for (let bad of BAD_TOKENS) {
		let query = 'token=' + encodeURIComponent(bad);
		assert.strictEqual((await get('/list?' + query)).status, 403, bad);
		assert.strictEqual((await get('/convertion?' + query)).status, 403, bad);
		assert.strictEqual((await get('/logs?soft_id=0&' + query)).body, 'Invalid token', bad);
		let status = JSON.parse((await get('/status?' + query)).body);
		assert.deepStrictEqual([status.global, status.messages.includes('Invalid token')], [undefined, true], bad);
		// A new token is generated, the received one is never sent back
		assert.match((await get('/token_generation?' + query)).body, /^[A-Za-z0-9]{30}$/, bad);
		assert.strictEqual((await upload(bad, {'a.fasta': '>a\nACGT\n'})).status, 403, bad);
		assert.strictEqual((await run(bad, {})).status, 400, bad);
	}
	let token = await newToken();
	assert.strictEqual((await get(`/list?token=${token}&token=${token}`)).status, 403);
});


test('logs are sent as text and the module identifier is checked', async () => {
	let token = await newToken();
	let res = await get(`/logs?token=${token}&soft_id=${encodeURIComponent('<script>alert(1)</script>')}`);
	assert.match(res.type, /^text\/plain/);
	assert.ok(!res.body.includes('<script>'));
});


test('file names are confined to the session', async () => {
	let token = await newToken();
	let names = ['../escaped.txt', '../../server.js', 'sub/file.txt', 'a&#0047;b.txt', '..', '.hidden',
		'exec.log', 'pipeline.conf', 'config.log', 'x_merger.rds', '--checkpoint=1', '-rf', 'exec.log.gz',
		'..gz', 'a*.fastq', 'a$.fastq', '<img src=x onerror=alert(1)>.csv', 'constructor'];
	for (let name of names) {
		let res = await upload(token, {[name]: 'content\n'});
		// The library that receives the files may drop a part of the name by itself
		assert.ok([200, 400].includes(res.status), name);
	}
	let items = await list(token);
	for (let item of items)
		assert.ok(!/^[.\-]|[\/*$<>]|\.(log|conf)$|_merger.rds/.test(item), item);
	for (let name of ['exec.log', 'pipeline.conf', 'config.log'])
		assert.strictEqual((await get(`/data/${token}/${name}`)).status, 404, name);
});


test('a refused name is reported and the other files are kept', async () => {
	let token = await newToken();
	let res = await upload(token, {'good.fasta': '>a\nACGT\n', 'exec.log': '{}'});
	assert.strictEqual(res.status, 400);
	assert.match(res.body, /exec\.log/);
	assert.deepStrictEqual(await list(token), ['good.fasta']);

	// The files are downloaded, not displayed
	let file = await get(`/data/${token}/good.fasta`);
	assert.strictEqual(file.headers.get('content-disposition'), 'attachment');
	assert.strictEqual(file.headers.get('x-content-type-options'), 'nosniff');
});


test('archives: links and hostile names are not extracted', async () => {
	let token = await newToken();
	let archive = tarGz([
		{name: 'link_R1.fastq', type: '2', link: '/etc/passwd'},
		{name: 'hard_R1.fastq', type: '1', link: '/etc/passwd'},
		{name: 'out', type: '2', link: '/app'},
		{name: 'out/server.js', content: 'broken'},
		{name: '../../escape_R1.fastq', content: '@a\nACGT\n+\nIIII\n'},
		{name: '/tmp/absolute_R1.fastq', content: '@a\nACGT\n+\nIIII\n'},
		{name: 'dir/--checkpoint=1', content: 'x'},
		{name: 'exec.log', content: '{}'},
		{name: 'dir/._metadata', content: 'x'}
	]);
	let res = await upload(token, {'hostile.tar.gz': archive});
	assert.strictEqual(res.status, 400);
	assert.match(res.body, /link_R1\.fastq/);
	// The other files are kept, flattened in the session (with their wildcard if any)
	assert.deepStrictEqual((await list(token)).sort(), ['absolute_R1.fastq', 'escape_R1.fastq', 'server.js']);
	assert.strictEqual((await get(`/data/${token}/link_R1.fastq`)).status, 404);
});


test('dangerous configurations are refused', async () => {
	let token = await newToken();
	let other = await newToken();
	const refused = [
		{0: module_('fasta-filtering', {fasta: '../../server.js'}, {filtered: 'a.fasta'})},
		{0: module_('fasta-filtering', {fasta: 'a.fasta'}, {filtered: '../../server.js'})},
		{0: module_('fasta-filtering', {fasta: 'a.fasta'}, {filtered: 'exec.log'})},
		{0: module_('asv-otu-filtering', {matrix: 'a.tsv'}, {filtered_matrix: 'b.tsv'}, {threshold: '1/../../x'})},
		{0: module_('otu-vsearch', {list_0_0: 'a.fasta'}, {otus_table: 'o.tsv'}, {t2s: '../../x.csv'})},
		{0: module_('constructor', {}, {})},
		{'../0': module_('fasta-filtering', {}, {})}
	];
	for (let config of refused)
		assert.strictEqual((await run(token, config)).status, 400, JSON.stringify(config));

	// The token of the configuration must be the verified one
	for (let configToken of [other, '..', '../..'])
		assert.strictEqual((await run(token, {}, configToken)).status, 403, configToken);
	assert.strictEqual((await run(token, {mail: 'a@b.org, c@d.org'})).status, 400);
	assert.strictEqual((await get(`/data/${token}/pipeline.conf`)).status, 404);
});


test('unexpected fields of a configuration are dropped', async () => {
	let token = await newToken();
	await upload(token, {'a.fasta': '>a;size=3;\nACGTACGTACGT\n'});
	let soft = module_('fasta-dereplication', {fasta: 'a.fasta'}, {derep: 'a_derep.fasta'});
	soft.out_jokers = {x: '../../escaped*'};
	assert.strictEqual((await run(token, {0: soft})).status, 200);
	await waitEnd(token);
	assert.ok(!(await get(`/data/${token}/pipeline.conf`)).body.includes('escaped'));
});


// A shell would run 'echo' and write INJECTED in a log: without shell, the quotes stay.
// The R packages may be missing: only this matters here.
test('no shell reads the file names or the parameters', async () => {
	let token = await newToken();
	const inject = ";echo INJ''ECTED;";
	let fasta = `a${inject}.fasta`;
	assert.strictEqual((await upload(token, {[fasta]: '>a;cluster=OTU0;\nACGT\n', 'tags.csv': T2S})).status, 200);
	assert.strictEqual((await run(token, {
		0: module_('assignment-fasta-IDTAXA', {fasta: fasta, classifier: 'c.RData'}, {assignIdTaxa: `x${inject}.tsv`},
			{threshold: '60' + inject}),
		1: module_('DADA2', {tags: 'tags.csv', fwd: fasta, rev: fasta},
			{asvs_tab: `t${inject}.tsv`, asvs_seq: 's.fasta', filter_stat: 'f.tsv'}, {by_lib: inject, pool: 'false'}),
		2: module_('lulu', {rep_set: fasta, otus_table: fasta}, {otus_lulu: 'l.tsv'},
			{similarity: '0.95', cooccurence: '0.95' + inject})
	})).status, 200);
	await waitEnd(token);
	for (let id of [0, 1, 2])
		assert.doesNotMatch((await get(`/logs?token=${token}&soft_id=${id}`)).body, /INJECTED/);
});


// Casper runs shell commands by itself
test('casper does not receive the names chosen by the user', async () => {
	let token = await newToken();
	const inject = ";echo INJ''ECTED;";
	await upload(token, {[`a${inject}.fastq`]: fastq(1), 'b.fastq': fastq(2)});
	assert.strictEqual((await run(token, {0: module_('casper', {fwd: `a${inject}.fastq`, rev: 'b.fastq'},
		{assembly: `c${inject}.fastq`}, {kmer: '17', quality: '19', mismatch: '0.5', min_length: '10'})})).status, 200);
	await waitEnd(token);
	let log = (await get(`/logs?token=${token}&soft_id=0`)).body;
	assert.match(log, /casper/);
	assert.doesNotMatch(log, /INJECTED|INJ''ECTED/);
});


// The file contains a function named 'get', that prints INJECTED
const HOSTILE_CLASSIFIER = 'H4sIAAAAAAAAAwtyiTDiiuBiYGBgYmBhYmJgYgYyWZiABCMDCwMnkGZOTy0BCoHE/6JL6enpAanfQPwPiNmQpZITS8CGMjAIIAlzevp5uTqHuLpwQfX8AwB67zqygQAAAA==';

test('a classifier can not replace the functions of the R scripts', async () => {
	let token = await newToken();
	await upload(token, {'c.RData': Buffer.from(HOSTILE_CLASSIFIER, 'base64'), 'a.fasta': '>a\nACGT\n', 't.tsv': 'OTU_ID\ts\na\t1\n'});
	assert.strictEqual((await run(token, {
		0: module_('assignment-fasta-IDTAXA', {fasta: 'a.fasta', classifier: 'c.RData'}, {assignIdTaxa: 'o.tsv'}, {threshold: '60'})
	})).status, 200);
	assert.strictEqual((await waitEnd(token)).global, 'aborted');
	let log = (await get(`/logs?token=${token}&soft_id=0`)).body;
	assert.match(log, /must contain a DECIPHER training set/);
	assert.doesNotMatch(log, /INJECTED/);
});


test('names of a configuration are never sent as HTML', async () => {
	let token = await newToken();
	await run(token, {0: module_('fasta-filtering', {fasta: '<img src=x>.fasta'}, {filtered: 'a.fasta'})});
	for (let path of ['/status', '/convertion', '/logs']) {
		let res = await get(`${path}?token=${token}&soft_id=0`);
		assert.match(res.type, /^text\/plain/, path);
		assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff', path);
	}
});


test('a failed clustering does not stop the server', async () => {
	let token = await newToken();
	await upload(token, {'a.fasta': '>a;size=3;\nACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT\n'});
	await run(token, {0: module_('otu-vsearch', {list_0_0: 'a.fasta'},
		{otus_table: 'o.tsv', centroids: 'c.fasta', reads: 'r.fasta'}, {similarity: 'abc'})});
	assert.strictEqual((await waitEnd(token)).global, 'aborted');
});


test('a tag-to-sample file that leaves the session is refused', async () => {
	let token = await newToken();
	await upload(token, {'tags.csv': T2S.replaceAll('lib1,', '../../escaped,'), 'primers.fasta': PRIMERS_FASTA,
		'lib1_R1.fastq': fastq(1), 'lib1_R2.fastq': fastq(2)});
	assert.strictEqual((await run(token, {0: demultiplexer()})).status, 200);
	let status = await waitEnd(token);
	assert.strictEqual(status.global, 'aborted');
	assert.match((await get(`/logs?token=${token}&soft_id=0`)).body, /must not contain/);
});


test('a library name of the tag-to-sample file is not read as an option', async () => {
	let token = await newToken();
	await upload(token, {'tags.csv': T2S.replaceAll('lib1,', '--lib,'), 'primers.fasta': PRIMERS_FASTA,
		'lib1_R1.fastq': fastq(1), 'lib1_R2.fastq': fastq(2)});
	let soft = demultiplexer();
	soft.params.inputs = {tags: 'tags.csv', primers: 'primers.fasta', '--lib_R1': 'lib1_R1.fastq', '--lib_R2': 'lib1_R2.fastq'};
	soft.params.outputs = {};
	assert.strictEqual((await run(token, {0: soft})).status, 200);
	assert.strictEqual((await waitEnd(token)).global, 'ended');
	assert.strictEqual((await get(`/data/${token}/mistags.tar.gz`)).status, 200);
});


// ----- Normal use -----

test('upload, demultiplexing, joining, OTU table', async () => {
	let token = await newToken();
	let res = await upload(token, {
		'tags.csv': T2S,
		'primers.fasta': PRIMERS_FASTA,
		'lib1_R1.fastq.gz': zlib.gzipSync(fastq(1)),
		'lib1_R2.fastq.gz': zlib.gzipSync(fastq(2))
	});
	assert.deepStrictEqual([res.status, res.body], [200, 'success']);
	assert.deepStrictEqual((await list(token)).sort(), ['lib1_R1.fastq', 'lib1_R2.fastq', 'primers.fasta', 'tags.csv']);

	res = await run(token, {
		0: demultiplexer(),
		1: module_('mergepair-vsearch', {fwd: 'tags*_fwd.fastq', rev: 'tags*_rev.fastq'}, {assembly: 'tags*_merge-vsearch.fasta'},
			{min_qual: '0', max_qual: '41', min_size: '1', max_size: '1000', max_diff: '5', min_overlap: '16'}),
		2: module_('otu-vsearch', {list_0_0: 'tags$_merge-vsearch.fasta'},
			{otus_table: 'otus.tsv', centroids: 'representative.fasta', reads: 'clustered.fasta'},
			{ordered_vsearch: true, t2s: 'tags.csv', similarity: '0.97'})
	});
	assert.deepStrictEqual([res.status, res.body], [200, 'Pipeline started']);

	let status = await waitEnd(token);
	assert.deepStrictEqual([status.global, status.jobs], ['ended', {0: 'ended', 1: 'ended', 2: 'ended'}]);

	assert.strictEqual((await get(`/data/${token}/otus.tsv`)).body, 'OTU_ID\tsampleA\tsampleB\nOTU0\t5\t3\n');
	for (let name of ['tags_lib1_sampleA_fwd.fastq', 'representative.fasta', 'mistags.tar.gz', 'tags*_fwd.fastq.tar.gz',
			'tags*_merge-vsearch.fasta.tar.gz'])
		assert.strictEqual((await get(`/data/${token}/${encodeURIComponent(name)}`)).status, 200, name);
});


test('an archive of reads gives a wildcard', async () => {
	let token = await newToken();
	let res = await upload(token, {'libs.tar.gz': tarGz([
		{name: 'run/', type: '5'},
		{name: 'run/s1_R1.fastq', content: fastq(1)},
		{name: 'run/s2_R1.fastq', content: fastq(1)}
	])});
	assert.deepStrictEqual([res.status, res.body], [200, 'success']);
	assert.deepStrictEqual((await list(token)).sort(), ['s*_R1.fastq', 's1_R1.fastq', 's2_R1.fastq']);
});
