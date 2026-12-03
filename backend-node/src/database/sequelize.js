const { Sequelize } = require('sequelize');
const { readDatabaseConfig } = require('../config/database');

function createSequelize(environment) {
    return new Sequelize({
        ...readDatabaseConfig(environment),
        dialect: 'postgres',
        logging: false
    });
}

module.exports = { createSequelize };
