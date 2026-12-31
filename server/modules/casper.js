const exec = require('child_process').spawn;
const fs = require('fs');
const path = require('path');


exports.name = 'casper';
exports.multicore = true;
exports.category = 'Paired-end joiner';

exports.run = function (os, config, callback) {
	let token = os.token;
	var options = config.params.params;
	var directory = '/app/data/' + token + '/';
	var outfile = config.params.outputs.assembly;
	outfile = directory + path.parse(outfile).name + '.fastq';

	// Casper runs shell commands built with the names of its files: it only gets fixed names,
	// in a private directory of the session
	var tmp_dir = fs.mkdtempSync(directory + '.casper-');
	fs.symlinkSync(directory + config.params.inputs.fwd, tmp_dir + '/fwd.fastq');
	fs.symlinkSync(directory + config.params.inputs.rev, tmp_dir + '/rev.fastq');

	var command = [tmp_dir + '/fwd.fastq',
		tmp_dir + '/rev.fastq',
		'-o', tmp_dir + '/merged',
		'-t', os.cores,
		'-k', options.kmer,
		'-d', options.quality,
		'-g', options.mismatch,
		'-w', options.min_length];

	// Joining
	console.log('Running casper');
	console.log('/app/lib/casper/casper_v0.8.2/casper', command.join(' '));
	fs.appendFileSync(directory + config.log, '--- Command ---\n');
	fs.appendFileSync(directory + config.log, 'casper ' + command.join(' ') + '\n');
	fs.appendFileSync(directory + config.log, '--- Exec ---\n');
	var child = exec('/app/lib/casper/casper_v0.8.2/casper', command);


	child.stdout.on('data', function(data) {
		fs.appendFileSync(directory + config.log, data);
	});
	child.stderr.on('data', function(data) {
		fs.appendFileSync(directory + config.log, data);
	});
	child.on('close', function(code) {
		var msg = code == 0 ? null : "casper terminate on code " + code;
		try {
			if (code == 0)
				fs.renameSync(tmp_dir + '/merged.fastq', outfile);
		} catch (err) {
			console.log(err);
			msg = 'casper did not write its result';
		}
		fs.rmSync(tmp_dir, {recursive: true, force: true});
		callback(os, msg);
	});
};
