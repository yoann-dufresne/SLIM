const fs = require('fs');
const formidable = require('formidable');
const path = require('path');
const exec = require('child_process').spawn;

const mailer = require('./mail_manager.js');
const validation = require('./validation.js');

exports.jokers = {};
exports.deletions = {};

exports.exposeDir = function (app) {
	// list data directory
	app.get('/list', function(req, res) {
		let token = req.query.token;

		if (!validation.sessionExists(token)) {
			res.status(403).send("bad token");
			console.log('/list bad token');
			return;
		}

		fs.readdir(validation.sessionDir(token), function(err, items) {
			// If the directory disappeared
			if (!items) {
				res.status(403).send("bad token");
				console.log('/list bad token');
				return;
			}

			// Hide logs, configurations and temporary files
			items = items.filter((item) =>
				!item.endsWith('.log') && !item.endsWith('.conf') && !item.startsWith('.'));

			let jok = exports.jokers[token] ? exports.jokers[token] : {};

			items = items.concat(Object.keys(jok));
			res.send(items);
		});
	});
};


let files_to_process = {};

exports.upload = function (app) {
	app.get('/convertion', function(req, res) {
		// File names: never read them as HTML
		res.type('text/plain');

		var token = req.query.token;

		if (!validation.isToken(token))
			res.status(403).send('Invalid token');
		else if (files_to_process[token])
			res.send(JSON.stringify(files_to_process[token]));
		else
			res.send('[]');
	});

	// Uploading files service
	app.post('/upload', function(req, res) {
		// create an incoming form object
		var form = new formidable.IncomingForm({
			// specify the maximum upload allowed, per file and for the whole request
			maxFileSize: 10 * 1024 * 1024 * 1024,
			maxTotalFileSize: 10 * 1024 * 1024 * 1024,
			// no limit on the number of files, empty files are accepted
			maxFiles: Infinity,
			allowEmptyFiles: true,
			minFileSize: 0
		});

		// set upload directory corresponding to the token send
		var token = null;
		var onError = false;
		var refused = [];
		var refuse = (name) => {
			console.log('/upload file refused: ' + JSON.stringify(name));
			refused.push(name);
		};

		form.on('field', function(name, value) {
			if (onError)
				return;

			if (name == 'token') {
				// Only one session per request
				if (validation.sessionExists(value) && (token == null || token == value)) {
					token = value;
					form.uploadDir = path.join(__dirname, '/data/' + value);
				} else {
					res.status(403).send('Invalid token');
					onError = true;
				}
			}
		});

		// every time a file has been uploaded successfully,
		// convert and rename it to it's orignal name
		form.on('file', function(field, file) {
			// formidable names: keep the same object shape for the processing functions
			file = {name: file.originalFilename, path: file.filepath};

			if (onError || token == null) {
				fs.unlink(file.path, function(){});
				return;
			}

			let is_gz = typeof file.name === 'string' && file.name.endsWith('gz');
			// The name of the decompressed file must be acceptable too
			let accepted = validation.isUploadName(file.name)
				&& (!is_gz || file.name.endsWith('.tar.gz')
					|| validation.isUploadName(validation.gunzippedName(file.name)))
				// Remove file if already exists
				&& remove_file(validation.sessionDir(token) + file.name);

			if (!accepted) {
				fs.unlink(file.path, function(){});
				refuse(file.name);
			} else if (is_gz)
				decompress_archive(token, file, refuse);
			else
				proccess_file(token, file, validation.sessionDir(token));
		});

		// log any errors that occur
		form.on('error', function(err) {
			console.log('An error has occured: \n' + err);
		});

		// once all the files have been uploaded, send a response to the client
		form.on('end', function() {
			if (onError)
				return;

			if (token == null) {
				res.status(403).send('Invalid token');
				return;
			}

			var send_success = () => {
				if (files_to_process[token] && files_to_process[token].length > 0)
					setTimeout(send_success, 100);
				else if (refused.length > 0)
					res.status(400).type('text/plain').send('Refused files (name or type not allowed): ' + refused.join(', '));
				else
					res.send('success');
			}
			send_success();

			// Remove previous deletion delay
			if (exports.deletions[token])
				clearTimeout(exports.deletions[token]);

			// Delete data after 2h if they are not used.
			exports.deletions[token] = setTimeout(
				() => {delete_session(token)},
				1000 * 3600 * 2
			);
		});

		// parse the incoming request containing the form data
		// (a callback is required, otherwise a parsing error stops the server)
		form.parse(req, (err) => {
			if (err && !res.headersSent)
				res.status(err.httpCode || 400).send('Upload error');
		});
	});
};


var delete_session = (token) => {
	fs.rm(validation.sessionDir(token), {recursive: true, force: true}, (err) => {
		if (err)
			console.log(err);
		else
			console.log(token + ': files deleted');
	});
};


// Remove a file if it exists. Returns false if the path can't be used for a file.
var remove_file = (filepath) => {
	try {
		if (fs.lstatSync(filepath).isDirectory())
			return false;
		fs.unlinkSync(filepath);
	} catch (err) {
		return err.code == 'ENOENT';
	}
	return true;
};


var decompress_archive = (token, archive, refuse) => {
	if (archive.name.endsWith('.tar.gz'))
		decompress_tgz(token, archive, refuse);
	else
		decompress_gz(token, archive, refuse);
};

var decompress_gz = (token, archive, refuse) => {
	let dir = validation.sessionDir(token);
	// gunzip does not overwrite an existing file
	if (!remove_file(dir + validation.gunzippedName(archive.name))) {
		fs.unlink(archive.path, ()=>{});
		refuse(archive.name);
		return;
	}

	if (!files_to_process[token])
		files_to_process[token] = [];
	files_to_process[token].push(archive.name);

	fs.renameSync(archive.path, dir + archive.name);
	archive.path = dir + archive.name;

	let gunzip = exec('gunzip', [archive.path]);

	gunzip.stdout.on('data', (data) => {
		console.log(data);
	});
	gunzip.stderr.on('data', (data) => {
		console.log(`stderr: ${data}`);
	});
	gunzip.on('close', () => {
		files_to_process[token].splice (files_to_process[token].indexOf(archive.name), 1);
	});
};

let decompress_tgz = function (token, archive, refuse) {
	let dir = validation.sessionDir(token);

	if (!files_to_process[token])
		files_to_process[token] = [];
	files_to_process[token].push(archive.name);

	// The files are first extracted apart, then moved if their name is acceptable
	let tmp_dir = fs.mkdtempSync(dir + '.extract-');
	let output = '';

	let extraction = exec('python3', ['-I', '/app/lib/python_scripts/extract_archive.py', archive.path, tmp_dir]);
	extraction.stdout.on('data', (data) => {
		output += data;
	});
	extraction.stderr.on('data', (data) => {
		console.log(`stderr: ${data}`);
	});
	extraction.on('close', (code) => {
		if (code == 0)
			add_extracted_files(token, tmp_dir, JSON.parse(output), refuse);
		else
			refuse(archive.name);

		fs.rmSync(tmp_dir, {recursive: true, force: true});
		fs.rmSync(archive.path, {force: true});
		files_to_process[token].splice (files_to_process[token].indexOf(archive.name), 1);
	});
};

var add_extracted_files = (token, tmp_dir, content, refuse) => {
	let dir = validation.sessionDir(token);
	let file_list = [];

	// Links and special files
	content.ignored.forEach(refuse);

	for (let entry of content.files) {
		// Hidden files (as the macOS metadata) are silently ignored
		if (entry.name.startsWith('.'))
			continue;

		if (!validation.isUploadName(entry.name) || file_list.includes(entry.name)
				|| !remove_file(dir + entry.name)) {
			refuse(entry.name);
			continue;
		}

		fs.renameSync(path.join(tmp_dir, entry.tmp), dir + entry.name);
		file_list.push(entry.name);
	}

	// Determine maximal prefix and suffix
	let prefix = null;
	let suffix = null;
	for (let name of file_list) {
		if (prefix == null)
			prefix = name;
		else {
			// Get the first idx for different
			let cmon_idx;
			for (cmon_idx=0 ; cmon_idx<prefix.length ; cmon_idx++)
				if (prefix[cmon_idx] != name[cmon_idx])
					break;
			prefix = prefix.substr(0, cmon_idx);
		}

		if (suffix == null)
			suffix = name;
		else {
			let delta_size = name.length - suffix.length;

			// Get the first idx for different
			let cmon_idx;
			for (cmon_idx=suffix.length-1 ; cmon_idx>=0 ; cmon_idx--) {
				if (suffix[cmon_idx] != name[cmon_idx + delta_size])
					break;
			}
			suffix = suffix.substr(cmon_idx+1);
		}
	}

	for (let name of file_list)
		proccess_file(token, {name: name, path: dir + name}, dir);

	// Create an archive joker
	if (file_list.length > 1 && (prefix.length > 0 || suffix.length > 0)) {
		if (!exports.jokers[token])
			exports.jokers[token] = {};

		exports.jokers[token][prefix + '*' + suffix] = file_list;
	}
};


var proccess_file = (token, file, upload_dir) => {
	// Add files to convertion array
	if (!files_to_process[token])
		files_to_process[token] = [];
	files_to_process[token].push(file.name);

	// Transform in unix format
	exec('dos2unix', [file.path, '-q'])
	.on('close', () => {
		exec('mac2unix', [file.path, '-q'])
		.on('close', () => {
			// Rename (the file may have been replaced or deleted in the meantime)
			try {
				fs.renameSync(file.path, path.join(upload_dir, file.name));
			} catch (err) {
				console.log(err);
			}

			files_to_process[token].splice (files_to_process[token].indexOf(file.name), 1);
		});
	});
};



exports.trigger_job_end = (token) => {
	// End mail
	mailer.send_end_mail (token);

	// Reminder
	setTimeout (
		() => {mailer.send_delete_reminder(token)},
		1000 * 3600 * 21
	);

	// Delete environment 24h15 after the process end
	setTimeout (
		() => {delete_session(token)},
		1000 * 3600 * 24 + 15 * 60000
	);
};
