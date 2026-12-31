const fs = require('fs');
const crypto = require('crypto');

const validation = require('./validation.js');


exports.tokens = {};

exports.token_generation = function (app) {
	app.get('/token_generation', function (req, res) {
		if (!validation.sessionExists(req.query.token)) {
			// The token is the only protection of a session: it must be unpredictable
			var token = '';
			for (var i=0 ; i<validation.TOKEN_LENGTH ; i++) {
				token += validation.TOKEN_ALPHABET.charAt(crypto.randomInt(validation.TOKEN_ALPHABET.length));
			}

			fs.mkdir(validation.sessionDir(token), function(){res.send(token);});
			exports.tokens[token] = token;
		} else {
			res.send(req.query.token);
		}
	});
	
}
